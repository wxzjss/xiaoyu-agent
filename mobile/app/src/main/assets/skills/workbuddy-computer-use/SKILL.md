---
name: workbuddy-computer-use
description: Operate apps and browsers through JavaScript and verify the results.
hidden: true
source: workbuddy-merge
---

【运行前提】依赖桌面自动化运行时；无通道时如实说明卡点。


# WorkBuddy Computer Use — JavaScript Computer Use

Find `run_js`, using ToolSearch if the tool is deferred. Follow its description for the first call, target selection, and action routing. Read the `api_doc` returned with the first cell for available APIs and their arguments, consent requirements, and recovery codes. `js_reset` clears JavaScript state and makes the reference available again on the next cell.

Use CLI commands for work they can complete directly. Use this MCP when the task needs live app or browser interaction, and follow the user's requested method when available. Keep computer-use calls inside `run_js` cells and combine related APIs as the task requires. Use the plugin's observation APIs for screenshots.

## Delegate and verify GUI work

Give the visual sub-agent a connected goal with the user's constraints and a verifiable result. Put each visual batch in one `run_js` cell with a bounded `for` loop. Set `target` using the discovery API described by `run_js`.

```js
const task = { ...target, task_id: "gui-task-1", instruction: "Complete the requested change and verify it." };
const max_loop_steps = 5;
for (let i = 0; i < max_loop_steps; i++) {
  const state = await get_app_state(target);
  const actions = await get_next_action(task, state.snapshot_ref);
  if (actions.status !== "running") return actions.status;
  await execute_actions(actions);
}
return "batch_limit";
```

Choose a batch size that covers the goal and final observation. Observe before each decision, pass the original suggestion to `execute_actions`, and verify the effect before repeating an uncertain action. When the requested result is already confirmed, return before asking for another action.

On a batch limit, inspect progress, observe a fresh frame and resume with the same `task_id` and target. A new goal or a replaced target needs a new `task_id`. Use `advisor.steps` to review actions and their frame references, and `advisor.result` for the terminal answer. To inspect an individual frame, call `get_snapshot({ snapshot_ref })` inside the cell. Return only the relevant observation or data.

## First-time isolated-desktop authorization

When `get_app_state` or `open_app` inside `run_js` reports `authorization_required` or `credential_required`, end the cell and call the `gui_setup_permission` tool directly; the authorization card appears only while that tool runs, so do not call `permSetup()` inside a cell. Ask the user to click the card, confirm the system prompt, and enter the computer password if asked. When it returns `all_granted: true`, start a new cell and observe again; on `waiting: true`, call it again; on `requires_reboot: true`, ask the user to restart and retry afterwards; on `actionable: false`, relay the message. `child_session_waiting_uac` and `child_session_preparing` mean setup is still in progress.

## Handle refusals and requests for input

Follow the recovery guidance in the tool result. If a suggestion or observation is stale, observe again before continuing. If the tool reports `APP_BLOCKED`, stop operating that app and give the user the supplied reply. Follow consent prompts and leave credentials, verification codes, and login steps to the user. Before an irreversible or external action, confirm the intended effect and recipient when the user has not already authorized it.
