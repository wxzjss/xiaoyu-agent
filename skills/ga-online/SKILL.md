---
name: ga-online
description: Game-Anything 子技能摘录：online。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For dedicated turn servers, community features or server-side fairness checks, inspect
`ga project capabilities --all --brief "<request>" --json`. Follow the
[runtime guide](../../../harness/cli/lib/project/production/SERVICES.md)
to compose a fresh kit and exercise the selected modules. Keep server data
out of game/. Report local, simulated and device results separately.

Choose live for simultaneous fixed steps or turn for strict revisions. For local pass-and-play use ga-multi-seat.
Identify the smallest authoritative transition and what each seat may see. Never send the host environment or a full private snapshot to clients.

Run `ga online init demo live` or `ga online init demo turn`. For an existing game, extract its pure transition, keep its original entry, and supply an adapter importing the transition relative to the future online/game.mjs. Review `ga online add project adapter.mjs --preview`, then repeat without --preview. Test the original game too. `ga online undo project` removes unchanged generated files and refuses edited ones.

The adapter exports mode, version (string), seats, optional ms, initial(), valid(state,seat,action), reduce(state,moves,revision), view(state,seat), result(state). Use JSON values, null for missing input, a truthy public result at game over. Validate bounds, resources and turn ownership. Keep rules synchronous and total. Live accepts the latest valid intent per seat per tick and advances even when idle. Turn applies one accepted action immediately. Change version when rules or wire meaning changes.

## Browser handoff

When the author describes a game, turn its verbs into server actions and a matching player interface. Implement their mechanics, artwork, statuses, controls and final outcome in online/game.mjs and online/ui.mjs. Keep transport and rooms independent. For existing projects use `ga online add DIR adapter.mjs --ui presentation.mjs --preview` and review both files. Without --ui the fallback lists view.legal IDs and the projected observation. The public UI module exports title, guide and render(board, frame), called first with null, then with seat, view, round, ready, present and end in frame. Render the board and return {status, actions} with [label, JSON action] pairs. Never include host rules or credentials in public modules.

Run `ga online check DIR` for a local seat smoke test on trusted authored code. Exercise the game in two separate browsers. Test the actual invitation, game objective, both winners or team outcome, reload, disconnect, replay and leave. An old terminal project can use `ga online upgrade DIR`. This backs up the old runtime, keeps game.mjs and refuses edited runtime files. Custom rules may need a new ui.mjs.

Use `ga online host DIR` for local testing or append `--lan` for a trusted network. Open the printed URL, create a room and privately share the copied invitation. Keep the host terminal open. An explicit local address after --lan selects a network, including a private overlay. For remote play the host can run `ga online host DIR --tunnel` with cloudflared installed. This publishes a temporary site through a third party. Do not launch it or send invitations without the user's permission. Alternatively, `--pinggy` uses OpenSSH on port 443 and exposes the site via Pinggy for a limited time. Both providers see forwarded traffic. Share only a verified invitation after the public probe succeeds. Set optional remoteMs for a distinct remote tick period on live adapters. For an existing gateway use `--public-url https://play.example.org --port 8787` and proxy the whole origin to loopback port 8787 with POST and X-GA-Invite intact. Review online/PLAY.md for troubleshooting. An invitation grants access to the running service. The browser keeps the seat token in session storage.

## Optional engine and terminal clients

For raw loopback development run node online/server.mjs and node online/play.mjs in two other terminals. Send one JSON object per line to both:
~~~
{"op":"match"}
{"op":"sync"}
{"op":"act","action":1}
{"op":"sync"}
~~~
Alternatively create with optional private:true and join by room, list public waiting rooms, leave explicitly. Each join issues an opaque bearer token. Keep it private. Within 30 seconds resume using sync with room and token. On expiry active games end by departure. Memory resets on server restart.

For a browser or engine replace local mutation with this loop. The included host serves browser modules directly. With a gated host pass the fragment key to http(url,key). For other engines implement the same HTTP POST JSON interface or inject a send function into Player and route decoded requests to authority(game).request.
~~~js
import {Player,http} from './online/client.mjs'
const player = new Player(http('/match'), '1')
await player.call('match')
while (!player.state.end) {
  const action = readIntent()
  const frame = action == null ? await player.call('sync') : await player.input(action)
  if (frame.error) report(frame.error)
  render(player.state.view, frame.rtt, frame.bytes)
  await new Promise(resolve => setTimeout(resolve, 100))
}
~~~
Serialize calls. After lost responses sync before retry. v=1, game=version, room and token accompany sync/input/leave. In a rematch include round from the current frame. Use rematch with round after game over to vote for another game. input includes action, seq=ack+1 and rev from last snapshot. Repeated/gapped inputs and outdated revisions (live allows four ticks) fail. ack acknowledges acceptance, not simulation. Interpolate remote positions between two snapshots. Predict only reversible local motion, replace with authoritative state on correction and replay unacknowledged intents only when safe. Never predict hidden choices or scores.

Ship Node 22+ with the online directory and adapter dependencies. No bundler required. HOST and PORT default to 127.0.0.1 and 8787. For public service separately provision TLS, access controls, quotas, origin checks and sticky routing. Do not publish the server source or log tokens. This single-process polling transport targets small low-frequency games. Test independent clients, lost responses, private views, final results and teardown before claiming support.

For a packed multi-seat turn task run `ga online add PACK env --preview` then apply without the preview flag. Run `node PACK/online/server.mjs` and use `node PACK/online/play.mjs http://127.0.0.1:8787 1.0.0` with the task version. Keep the whole package server-side. The bridge projects legal actions and observations from a restored host snapshot per room. Only the SDK and rendering code belong in the client build.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
