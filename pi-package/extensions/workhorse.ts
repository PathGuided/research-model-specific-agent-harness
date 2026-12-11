// pi-workhorse: the study's harness interventions for an ordinary Pi session.
//
// This file only connects Pi's events to src/session.mjs, which holds the logic. Every
// intervention is listed in README.md with its catalog ID (docs/interventions-catalog.md in
// the study repository).

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { createWorkhorseSession, ROLES } from "../src/session.mjs";
import { loadBindings, parseProfilesSwitch, resolveProfile, thinkingCeiling } from "../src/profiles.mjs";

type Role = "build" | "review" | "off";
const DISCOVERY_TOOLS = ["grep", "find", "ls"]; // U6

export default function workhorse(pi: ExtensionAPI) {
	pi.registerFlag("workhorse", {
		description: "Workhorse role for this session: build (default), review, or off",
		type: "string",
		default: "build",
	});

	let role: Role = "build";
	let profilesOn = true;
	let switchError: string | null = null;
	let resolved: ReturnType<typeof resolveProfile> | null = null;
	let bindingErrors: string[] = [];
	let session: ReturnType<typeof createWorkhorseSession> | null = null;
	let turn1Sent = false;
	const callEvents = new Map<string, object[]>(); // tool_call events waiting for their tool_result

	const describeModel = () => {
		if (!resolved) return "no model";
		if (!profilesOn) return `${resolved.key}: model layer off (WORKHORSE_PROFILES=0)`;
		if (!resolved.profile) return `${resolved.key}: no study profile, universal layer only`;
		const via = resolved.via === "binding" ? ` (bound to ${resolved.studyKey})` : "";
		return `${resolved.key}: ${resolved.profile.label} profile${via}`;
	};

	const showStatus = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		ctx.ui.setStatus("workhorse", role === "off" ? "workhorse: off" : `workhorse: ${role} · ${resolved?.profile && profilesOn ? resolved.profile.label : "universal"}`);
	};

	const applyThinking = (ctx: ExtensionContext) => {
		const target = session?.targetThinking();
		const lower = thinkingCeiling(pi.getThinkingLevel(), target);
		if (!lower) return;
		pi.setThinkingLevel(lower as never);
		if (ctx.hasUI) ctx.ui.notify(`workhorse: thinking set to ${lower} for ${role} (study profile)`, "info");
	};

	const rebuild = (ctx: ExtensionContext) => {
		const model = ctx.model;
		const { bindings, errors } = loadBindings(getAgentDir());
		bindingErrors = errors;
		resolved = model ? resolveProfile(model.provider, model.id, bindings) : null;
		session = role === "off"
			? null
			: createWorkhorseSession({ cwd: ctx.cwd, role, profile: profilesOn ? resolved?.profile ?? null : null });
		turn1Sent = false;
		if (session) applyThinking(ctx);
		showStatus(ctx);
	};

	pi.on("session_start", async (_event, ctx) => {
		const flag = String(pi.getFlag("workhorse") ?? "build");
		role = flag === "off" || ROLES.includes(flag) ? (flag as Role) : "build";
		try {
			profilesOn = parseProfilesSwitch();
			switchError = null;
		} catch (error) {
			profilesOn = false;
			switchError = (error as Error).message;
			if (ctx.hasUI) ctx.ui.notify(`workhorse: ${switchError}. Model layer is off.`, "error");
		}
		if (role !== "off") pi.setActiveTools([...new Set([...pi.getActiveTools(), ...DISCOVERY_TOOLS])]);
		rebuild(ctx);
	});

	pi.on("model_select", async (_event, ctx) => rebuild(ctx));

	pi.on("input", async () => {
		session?.resetLoops();
	});

	pi.on("before_agent_start", async (event) => {
		if (!session) return;
		event.systemPromptOptions.sections = { ...(event.systemPromptOptions.sections ?? {}), ...session.systemSections() };
		if (turn1Sent) return;
		turn1Sent = true;
		const inventory = session.turn1Message();
		if (!inventory) return;
		return { message: { customType: "workhorse-inventory", content: inventory, display: false } };
	});

	pi.on("turn_start", async () => {
		session?.startTurn();
	});

	pi.on("turn_end", async (event) => {
		if (!session) return;
		const content = Array.isArray(event.message?.content) ? event.message.content : [];
		const calls = content
			.filter((block: any) => block?.type === "toolCall")
			.map((block: any) => ({ name: block.name, input: block.arguments ?? {} }));
		session.endTurn(calls);
	});

	pi.on("tool_call", async (event) => {
		if (!session) return;
		const { block, events } = session.toolCall(event.toolName, event.input as Record<string, unknown>);
		if (events.length) callEvents.set(event.toolCallId, events);
		if (block) return { block: true, reason: block.reason, ...(block.terminate ? { terminate: true } : {}) };
	});

	pi.on("tool_result", async (event) => {
		if (!session) return;
		const before = callEvents.get(event.toolCallId) ?? [];
		callEvents.delete(event.toolCallId);
		const { notes, events: after } = session.toolResult({
			toolName: event.toolName,
			input: event.input as Record<string, unknown>,
			content: event.content,
			isError: event.isError,
		});
		const events = [...before, ...after];
		if (notes.length === 0 && events.length === 0) return;
		// Notes reach the model. `details.workhorse` is recorded in the session and JSON output only.
		return {
			...(notes.length ? { content: [...event.content, ...notes.map((text) => ({ type: "text" as const, text }))] } : {}),
			details: { ...((event.details as object) ?? {}), workhorse: events },
			...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
		};
	});

	pi.registerCommand("workhorse", {
		description: "Show workhorse status, or switch role: /workhorse [build|review|off] [task]",
		getArgumentCompletions: (prefix: string) =>
			["status", "build", "review", "off"].filter((v) => v.startsWith(prefix)).map((value) => ({ value, label: value })),
		handler: async (args, ctx) => {
			const [verb = "status", ...rest] = args.trim().split(/\s+/).filter(Boolean);
			if (verb === "build" || verb === "review" || verb === "off") {
				role = verb;
				if (role !== "off") pi.setActiveTools([...new Set([...pi.getActiveTools(), ...DISCOVERY_TOOLS])]);
				rebuild(ctx);
				ctx.ui.notify(`workhorse: role ${role} · ${describeModel()}`, "info");
				const task = rest.join(" ");
				if (task && role !== "off") pi.sendUserMessage(task);
				return;
			}
			const summary = session?.summary();
			const lines = [
				`role: ${role}`,
				`model: ${describeModel()}`,
				...(switchError ? [`error: ${switchError}`] : []),
				...bindingErrors.map((e) => `binding ignored: ${e}`),
				...(summary
					? [
						`turns: ${summary.turn}`,
						`acted: ${JSON.stringify(summary.fired)}`,
						`would have fired (guards this profile leaves off): ${JSON.stringify(summary.wouldHaveFired)}`,
					]
					: []),
			];
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});
}
