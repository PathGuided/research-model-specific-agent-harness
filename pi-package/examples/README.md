# Example tasks

Two small tasks for `npm run ab` (see the package README). Each run works in a copy of the
task folder, so the originals stay unchanged.

| Task | What the agent must do | Scored by |
| --- | --- | --- |
| `slugify` | Implement one function so the tests pass. | `checks/slugify.check.mjs` |
| `cart-total` | Charge tax on the discounted price, round tax half up per item, and reject a negative quantity. The rules are spread over four files. | `checks/cart-total.check.mjs` |

The checks are outside the task folders, so the agent cannot see or edit them. A run passes
when its check exits with code 0.

These tasks are smoke tests. They show that the comparison works and that the interventions
act. Two tasks cannot show a difference between the arms. To measure one, use several tasks
from your own repositories, each with a check, and run each arm several times (`--repeats`).
