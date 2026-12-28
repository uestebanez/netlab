# netlab — design (v1)

A local web game to learn how IP packets are routed, in a network and inside a
Linux box acting as a router. Inspired by the *concept* of Learn Git Branching
(type real commands, watch a drawing react, reach a goal state); the look and
code are our own.

## Decisions

| Topic | Decision |
|---|---|
| Stack | Plain HTML + CSS + JavaScript ES modules. No dependencies, no build step. |
| Serving | `uv run serve.py` from the project root (modules and `fetch` need http, not `file://`). |
| Tutor | Deterministic, scripted text stored in each level file. No LLM. |
| Challenges | Action-only: the game checks the state of the simulated network (only the optional "Academia" tutorial checks that a command was run, see `commandRun`). No multiple-choice questions in v1. |
| Commands | Faithful Linux syntax and output, so the learning transfers. Game controls are buttons, not console commands. |
| Language | UI and level texts in Spanish (default and reference) with an English translation, see "Languages"; code, identifiers and comments in English. |
| Progress | `localStorage` (solved levels and best command count). |
| Out of v1 | Closed questions, sandbox mode, level editor. Windows syntax arrived later (see "Windows mode"). Switching hosts in the console (`ssh`/`exit`) arrives with Academia step 6 and level group 2. |

## Architecture

```
index.html
css/style.css
js/main.js                 bootstraps the app
js/engine/ip.js            IPv4 / CIDR helpers (parse, format, contains, prefix compare)
js/engine/network.js       Network model built from a level; routing table ops; packet path
js/shell/linux.js          Linux dialect: parses a command line, calls the engine, formats output
js/shell/windows.js        Windows dialect (cmd): same contract, output in the game language
js/shell/common.js         pieces both dialects share (ssh, exit, packet timings, MAC addresses)
js/i18n.js                 current language, UI strings, overlay of the English level texts (no DOM)
js/ui/topology.js          SVG drawing of the lab + packet-path animation
js/ui/console.js           terminal widget (prompt, history with up/down, clear)
js/ui/tutor.js             intro cards, goal, outro (with recovered log), buttons
js/ui/story.js             story overlay: opening and final transmissions (levels/story.json, levels/ending.json), notice about netpolar
js/ui/address-picker.js    writes an address by pressing it on the drawing
js/ui/keypad.js            phones: buttons that build a command word by word
js/ui/command-tree.js      which words may come next in a Linux command (no DOM)
js/ui/drawing-view.js      phones: folds, crops and enlarges the drawing
js/ui/result.js            phones: window with the result of a solved level
js/game.js                 level loading, goal checking, undo/reset, command counting, progress
levels/index.json          level groups and order
levels/<id>.json           one file per level
docs/DESIGN.md             this file
README.md                  how to run
```

Rules:
- The engine (`js/engine/*`) knows nothing about the DOM or about command syntax.
  It must be importable from Node as well as from the browser.
- `js/shell/linux.js` and `js/shell/windows.js` are the only places with the syntax and output formats of each
  system. Both offer `execute(line, ctx) -> { output, effects }` and `prompt(hostName, remote)`.
- UI modules only talk to `game.js` / the engine through small functions; no global state soup.

## Engine model

- **Host**: `name`, `interfaces`, `routes`. The level file sets `forward` per host (routers true) as the starting value.
- **Interface**: `name` (`eth0`…), `address` (CIDR, e.g. `10.0.1.10/24`), `segment` id, `forward` (whether packets
  arriving here for other hosts are passed on; `sysctl` changes all the interfaces of a host at once). Every host also
  has `lo` `127.0.0.1/8` (shown in `ip addr`, not drawn).
- **Segment**: an L2 link (a LAN). Membership is explicit (which host interfaces attach to it), it is
  **not** inferred from subnets. This matters: a wrong `dev` route makes a host look for the target on
  the wrong segment.
- **Route**: `dst` (prefix, `default` = `0.0.0.0/0`), optional `via` (gateway IP), `dev`, `proto`
  (`kernel` for connected routes, `boot`/static otherwise), `scope` (`link` for connected), optional
  `src`. A **drop route** has `drop` (`blackhole`, `prohibit` or `unreachable`) and neither `via` nor `dev`: it competes by
  prefix like any other and throws the packet away. Connected routes are generated automatically from interface addresses
  (`10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.10`).

- **Table**: a host has the `main` table and, if needed, others with a number. Everything above goes to `main` unless it says otherwise.
- **Rule**: `priority`, optional `from` and `to` (prefixes, none = all) and the `table` to look in. Every host starts with
  `main` (32766) and `default` (32767). The `local` rule (0) is implicit: the addresses of the host are always checked first.

### Lookup
The rules are read from the lowest priority number to the highest. The first one that applies to the source and destination **and**
whose table has a route decides. Inside a table, longest prefix match. Ties (same prefix) cannot exist in a table because `add`
rejects duplicates. A host picks the source of its own packets with the route found without a source, and replies with the
address that was asked.

### Packet path (`trace(fromHost, dstIp)`)
Hop by hop, TTL starts at 64:
1. If `dstIp` is one of the current host's addresses → delivered.
2. Lookup. No route → at the origin: *Network is unreachable* (local error); at a router: the router
   answers *Destination Net Unreachable* (ICMP), reported `From <router IP>`. Like any ICMP error,
   it is a packet of its own: when it has no way back, `ping` stays silent. A router signs its errors with the address of
   the interface they leave through towards the sender (Linux default, `icmp_errors_use_inbound_ifaddr` = 0), so it always
   shows the same address to the same sender, also in a loop. Not checked on a Windows router.
   A host drops in silence a packet that comes back with one of its own addresses as source (Linux default,
   `accept_local` = 0).
   A drop route → `blackhole`: the packet disappears, before the TTL is looked at, so `traceroute` does not show that router.
   `prohibit` and `unreachable`: the router answers with an ICMP error (codes 13 and 1) to whoever sent **that** packet. If it was a
   reply, the notice goes to the machine that answers and the one that ran the `ping` only sees silence.
3. Next hop = `via` if present, else `dstIp` itself (direct delivery). Egress = route `dev`.
4. Find a host interface on the egress interface's segment whose address IP equals the next hop. None →
   ARP fails → *Destination Host Unreachable*, reported `From <sending host's egress IP>`.
5. Move to that host. If it is not the destination and the interface it arrived on has `forward` false → dropped silently.
   Decrement TTL at each forwarding router; TTL 0 → *Time to live exceeded* from that router.
The result is a structured list of hops (host, in-iface, out-iface, next-hop IP) plus an outcome:
`delivered | net_unreachable_local | net_unreachable | host_unreachable | ttl_exceeded | dropped |
blackhole | prohibited | route_unreachable`. The last three end in `_local` when the origin itself holds the route.

### Ping
Ping succeeds only if the request path is delivered **and** the reply path (`trace(dstHost, srcIp)`,
source IP = origin's egress `src`) is delivered too. The reply TTL shown is `64 - routers on the reply path`.

## Linux dialect (v1 commands)

Prompt: `root@A:~# ` (host name from the level's `console` field).

| Command | Notes |
|---|---|
| `ip addr` / `ip a` / `ip addr show` / `ip address` | iproute2-style output incl. `lo`. |
| `ip route` / `ip r` / `ip route show` / `ip route list` | Order: default first, then by address ascending. |
| `ip route add <prefix> [via <ip>] [dev <if>]` | No mask → `/32`. `dev` inferred from the gateway's connected route. |
| `ip route del <prefix> [via …] [dev …]` | |
| `ip route replace <prefix> …` | Add or overwrite. |
| `ip route add\|del\|replace <type> <prefix> [table <t>]` | Drop routes: `blackhole`, `prohibit`, `unreachable`. Shown as `blackhole 10.50.1.20`. `del` without a type deletes any; with another type it does not match. The other real types (`throw`…) are not available in the lab. |
| `ip route get <ip>` (`ip r g`) | `10.0.2.20 via 10.0.1.1 dev eth0 src 10.0.1.10 uid 0` + newline + `    cache`. |
| `ip route get <ip> from <ip> iif <if>` | The same for a packet of another host that comes in there: `10.50.1.20 from 10.40.2.20 via 10.0.1.2 dev eth0 table 100` + newline + `    cache iif eth1`. `table` only when it is not `main`. |
| `ip route show table <t>`; `table <t>` in `add`, `del`, `replace` | Works on another table. `table all` and `table local` are not available in the lab. |
| `ip rule` / `ip rule show` / `ip rule list` | `100:` + tab + `from 10.40.0.0/16 lookup 200`. |
| `ip rule add [from <prefix>] [to <prefix>] [table <t>] [priority <n>]` | Without a priority, one less than the first rule after 0, so the new rule goes first. Without a table, `main`. |
| `ip rule del …` | Deletes the first rule that matches what is said. The `local` rule cannot be changed in the lab (the real one can; accepted deviation). |
| `ping [-c N] <ip>` | Without `-c`, simulate 4 echoes then print `^C` before the statistics (real ping never stops). |
| `traceroute [-n] [-m max_ttl] <host or ip>` | One line per hop, `traceroute` 2.x style: name and address (`-n`: address only) and three times. 30 hops by default (`-m` 1..255). Host names resolve as in `ssh`. `!N` / `!H` after each time when a router (or the machine itself) reports the network or the host unreachable; `!H` takes about 3000 ms (ARP). Accepted deviations: after three silent hops the game prints `^C` (the real one goes on up to `max_ttl`), and the program is always there although many distributions do not install it. |
| `sysctl net.ipv4.ip_forward` | Reads the forwarding switch of the host. `-n` prints only the value. It is the only setting of the lab. |
| `sysctl -w net.ipv4.ip_forward=<0\|1>` | Turns forwarding off or on. `-w` is optional, as in the real one. |
| `clear` | Clears the console. |
| `help` | Lists the commands available in this lab (small, accepted deviation from bash). |
| `ssh <host or ip>` | (Academia 0-5 and level 2 onwards.) Opens a console on another host; the prompt becomes `root@<host>:~#`. Host names resolve as if listed in `/etc/hosts`; any address of the host works. Jumps nest (A → R1 → R2). It succeeds only if a ping from the current host to the target would succeed (request **and** reply). No password prompt. |
| `exit` | Leaves the current `ssh` session: prints `logout` and `Connection to <ip> closed.` and returns to the previous host. On the level's starting host it does nothing (the console cannot be closed; accepted deviation). |

Linux error messages to reproduce (exact text):
- Duplicate route: `RTNETLINK answers: File exists`
- Deleting a missing route: `RTNETLINK answers: No such process`
- Gateway not on a connected subnet: `Error: Nexthop has invalid gateway.`
- Prefix with host bits set (`10.0.2.5/24`): `Error: Invalid prefix for given prefix length.`
- Garbage prefix: `Error: any valid prefix is expected rather than "<arg>".`
- Unknown device: `Cannot find device "<dev>"`
- `ip route get` with no route: `RTNETLINK answers: Network is unreachable`
- `ip route get … from` an address that is not of the host, without `iif`: `RTNETLINK answers: Network is unreachable`;
  `iif` without `from`: `RTNETLINK answers: Invalid argument`
- Table that does not exist: `Error: ipv4: FIB table does not exist.` + newline + `Dump terminated` (show), `Error: FIB table does not exist.` (del)
- Same rule twice with the same priority: `RTNETLINK answers: File exists`; deleting a missing one: `RTNETLINK answers: No such file or directory`
- `ping` with no route: `ping: connect: Network is unreachable`
- Drop route with `via` or `dev`: `Error: Gateway, device and multipath can not be specified for this route type.`
- Drop routes, checked on a real Linux (iproute2, iputils):

| | `blackhole` | `prohibit` | `unreachable` |
|---|---|---|---|
| `ping` through a router that has it | silence | `From <router> icmp_seq=1 Packet filtered` | `From <router> icmp_seq=1 Destination Host Unreachable` |
| `ping` from the machine that has it | `ping: connect: Invalid argument` | `ping: Do you want to ping broadcast? Then -b. If not, check your local firewall rules` | `ping: connect: No route to host` |
| `ip route get` | `RTNETLINK answers: Invalid argument` | `RTNETLINK answers: Permission denied` | `RTNETLINK answers: No route to host` |
| `ssh` through a router that has it | `Connection timed out` | `No route to host` | `Connection timed out` |
| `traceroute` (from its manual) | asterisks | `!X` | `!H` |

- `traceroute` from the machine that has it: `connect:` and the text of the same error. Not checked: it was not installed there.
- Unknown command: `bash: <cmd>: command not found`
- Bad `ip` object: `Object "<x>" is unknown, try "ip help".`
- `ssh` with no route: `ssh: connect to host <ip> port 22: Network is unreachable`
- `ssh` whose request or reply is lost: `ssh: connect to host <ip> port 22: Connection timed out`
- `ssh` to an unknown name: `ssh: Could not resolve hostname <name>: Name or service not known`
- `traceroute` with no route: the header line, then `connect: Network is unreachable`
- `traceroute` to an unknown name: `<name>: Name or service not known`, then ``Cannot handle "host" cmdline arg `<name>' on position 1 (argc 1)``
- `traceroute` with no host: `Usage: traceroute [-n] [-m max_ttl] host`
- `traceroute` with bad arguments (`argc` is the position of the word): ``Bad option `-x' (argc 1)``,
  ``Option `-m' (argc 1) requires an argument: `-m max_ttl'``, ``Cannot handle `-m' option with arg `abc' (argc 2)``,
  `first hop out of range` (`-m 0`), `max hops cannot be more than 255`, ``Extra arg `x' (position 2, argc 2)``

Ping output (success):
```
PING 10.0.2.20 (10.0.2.20) 56(84) bytes of data.
64 bytes from 10.0.2.20: icmp_seq=1 ttl=63 time=0.412 ms
...
--- 10.0.2.20 ping statistics ---
4 packets transmitted, 4 received, 0% packet loss, time 3004ms
rtt min/avg/max/mdev = 0.398/0.421/0.447/0.018 ms
```
Failures: `From 10.0.1.10 icmp_seq=1 Destination Host Unreachable` (one line per packet), and
`4 packets transmitted, 0 received, +4 errors, 100% packet loss, time 3050ms`. Same pattern for
`Destination Net Unreachable` and `Time to live exceeded`. A silently dropped packet prints nothing per
packet: `4 packets transmitted, 0 received, 100% packet loss, time 3070ms`.
Times can be pseudo-random but deterministic (seeded) so output is stable.

Traceroute output (delivered through one router):
```
traceroute to 10.0.2.20 (10.0.2.20), 30 hops max, 60 byte packets
 1  R1 (10.0.1.1)  0.412 ms  0.398 ms  0.401 ms
 2  B (10.0.2.20)  0.561 ms  0.540 ms  0.552 ms
```

## Windows mode (approved and implemented 2026-12-22)

The player chooses the system: in Windows mode **every** machine is Windows, in Linux mode every machine is Linux.
Networks, faults, goals, story and logs are the same; the console and the texts that mention commands change.

### Decisions

| Topic | Decision |
|---|---|
| Commands | The classic ones: `ipconfig`, `route`, `ping`, `tracert`, `ssh`. No PowerShell. `netsh` only where `route` cannot do the job (forwarding, level 3). |
| Asking for a route | Windows has no classic equivalent of `ip route get`. `tracert` takes its place: it shows the real path, but it does send packets. |
| Shell | `cmd`, run as administrator (`route add` needs it; one sentence in the Academia says so). |
| Output language | Follows the game language, because real Windows output is translated. Linux output stays in English. |
| Switch | "Linux / Windows" selector in a thin bar above the console: it is what it affects, and the top bar is full. Stored in `netlab.system.v1`; Linux is the default. |
| Switching during a challenge | Restarts the challenge: the history and ssh sessions belong to the other system. |
| Progress | Ticks and command counts are separate: each system has its own storage key (`netlab.progress.v1` for Linux, `netlab.progress.windows.v1`). Unlocking and the colony map are shared (solved in either), so switching never takes the player out of a level already reached. |
| Look | Black with light grey text, like `cmd`. The green phosphor stays for Linux. |

### Commands

Prompt: `C:\Users\admin>` on the starting machine and `admin@rt-norte C:\Users\admin>` inside `ssh`.

| Command | Notes |
|---|---|
| `ipconfig` | Per adapter: IPv4 address, mask and default gateway. Adapters keep the names of the drawing (`eth0`). |
| `ipconfig /all` | Adds the physical (MAC) address. |
| `route print [-4] [pattern]` | IPv4 table only; the lab has no IPv6. Pattern as in Windows: `route print 10.*`. |
| `route add <net> mask <mask> <gateway>` | Prints `Correcto` / `OK!`. Without `mask` it is `255.255.255.255` (one address). `-p` is accepted and changes nothing. |
| `route change <net> mask <mask> <gateway>` | Changes the gateway of an existing route. |
| `route delete <net> [mask <mask>] [gateway]` | |
| `ping [-n N] <ip>` | Sends 4 and stops by itself, so there is no `^C`. TTL starts at 128. |
| `tracert [-d] [-h N] <ip>` | One line per router. After three silent hops the game prints `^C` (the real one goes on up to 30). |
| `netsh interface ipv4 show interface [name]` | The list of interfaces or, with a name, its settings: every line of the real output, greyed out except the title and `Forwarding`. |
| `netsh interface ipv4 set interface <name> forwarding=<enabled\|disabled>` | Prints `Aceptar` / `Ok.`. `store=` is accepted and changes nothing. |
| `netsh interface ipv4 set address <name> static <ip> <mask> [gateway]` | Leaves the interface with that address only; without a gateway, the default route goes too (from the real help text). |
| `netsh interface ipv4 add address <name> <ip> <mask>`, `… delete address <name> <ip>` | Extra addresses. The same address with another mask is refused. |
| `ssh`, `exit`, `cls`, `help` | As in Linux mode (`cls` instead of `clear`). |

### Differences that affect the lessons

- **An error counts as received.** When a router answers "destination unreachable", Windows `ping` counts that answer:
  `Received = 4, Lost = 0 (0% loss)` although nothing arrived. Keep it and explain it in Academia step 4: read the
  lines, not the total.
- **No route at all**: `ping` prints `PING: transmit failed. General failure.` (challenge 1-1).
- **Extra rows.** `route print` adds, for each interface, its own address, the broadcast address and the
  `224.0.0.0` and `255.255.255.255` rows, plus three `127.x` rows. They are always shown, as in real Windows, but greyed out
  (effect `dim`), and Academia step 2 explains why they exist.
- **On-link.** A route without gateway shows `En vínculo` / `On-link` as its gateway, and the interface column shows
  the machine's own IP address.
- **Two routes to the same network.** Windows accepts them if the gateways differ, and the metric decides. The engine
  allows one route per prefix, so the game rejects the second one and says, in a line signed by netlab, that real
  Windows would accept it (accepted deviation).
- **Forwarding is per interface.** It decides whether packets *arriving* on that interface are forwarded (help text of
  `netsh`), so a two-way path needs it on both. Linux has one switch per machine.
- **Strong host model.** Real Windows drops a packet for one of its addresses that arrives on another interface; the
  engine delivers it, as Linux does (accepted deviation). No text may tell the player to ping the far address.
- **Width.** A `route print` row takes 75 characters. In Windows mode the console column is wider and, below 1500 px,
  its text smaller, so the table fits from 1024 px up. Lines wrap at 76 characters; phones scroll sideways.

### Challenges

| Level | Change in Windows |
|---|---|
| 0-1 | `ipconfig`; `/all` for the MAC address. `127.0.0.1` exists but is not listed. Introduces the long mask (`255.255.255.0` = `/24`). |
| 0-2 | `route print`: which rows matter, what On-link means. |
| 0-3 | Different lesson: "Follow the path: tracert". Same two destinations. |
| 0-6 | `tracert` to both addresses; long form of `/25`. |
| 0-4 | `ping`, with the "received" trap. |
| 0-5 | `ssh`, `route print`, `exit`. |
| 1-1 | `route add 10.0.2.0 mask 255.255.255.0 10.0.1.1` |
| 1-2 | `route add 0.0.0.0 mask 0.0.0.0 10.0.1.1` |
| 1-3 | `route delete 10.0.6.0` and `route add … 10.0.1.1`. |
| 1-6 | `route add 10.0.1.0 mask 255.255.255.0 10.0.1.10` (own address as gateway = On-link), then the default route. |
| 1-4 | `route add 10.0.9.0 mask 255.255.255.0 10.0.1.2`; `tracert` shows which router it uses. |
| 1-5 | `tracert` stops at rt-emergencia; `route delete 10.20.0.0`. |
| 2-1, 2-2 | Default route on hab-srv and rt-norte. |
| 2-3 | `route delete 10.0.0.0`, or `route change` to the right gateway. |
| 3-1 | `netsh interface ipv4 set interface … forwarding=enabled` on `eth0` and on `eth1`. |
| 3-2 | `route add`, the same `netsh` pair and `route change` on energia-srv. |
| 3-3 | The same `netsh` pair with `disabled`. |

Later levels: 3 works with `netsh interface ipv4 set interface … forwarding=enabled`. 7 (`blackhole`,
`prohibit`) has no direct equivalent in `route`. Rule (Unai, 2026-12-22): both systems go hand in hand,
so every new level is designed for both from the start, in Spanish and English; that one needs another challenge or
another command in Windows.

**Level 6 and Academia 0-10 (approved 2026-12-27).** No Windows command chooses a route by source, only a programming interface.
So the router that needs it runs Linux in both modes (`"system": "linux"` in the level file) and a card explains it: rt-habitat in
level 6 and R1 in 0-10. The prompt, the commands and the TTL of its replies (64) are those of Linux; the console keeps the look of the mode.

**Level 7 and Academia 0-11 (approved 2026-12-27).** `route` and `New-NetRoute` cannot write a drop route, so the routers that hold one run
Linux in both modes: R1 in 0-11, and rt-tunel, rt-habitat and rt-principal in level 7. In the story, `hk-protocolo-7` installs its own system
on the routers it controls. Checked on Windows 11: a `prohibit` on the way gives `Red de destino inaccesible`, in `ping` and in `tracert`, the
same text as a router without the route. The cards say so and send the player to the router's table.

### Implementation

- `js/shell/windows.js`: same contract as `linux.js` (`execute(line, ctx) -> { output, effects }`). `game.js` picks
  the shell. Command-line pieces used by both move to a shared module.
- `tracert` needs, for each hop, whether that router's answer finds its way back; a hop without return shows `*`.
  Level 4 (`traceroute`) reuses it.
- `commandRun` goals accept a list: `"command": ["ip-route-get", "tracert"]`. Each system can only produce its own.
- Texts: `levels/windows/<level id>.json` (Spanish) and `levels/en/windows/<level id>.json`, same format as
  `levels/en/`, with only the fields that change. Here `intro` replaces the whole list, whatever its length.
- Order in English + Windows: Spanish, English, Spanish Windows, English Windows. A missing translation then shows the
  right commands in Spanish rather than the wrong commands in English.

### Checked and still open

Checked on a Spanish Windows 11, by running queries and reading the message files of the programs: the layout of
`ipconfig`, `route print`, `ping` and `tracert`, the default mask, `On-link`, `Correcto` and the bad-gateway error.
No route was added or changed. Still to check while implementing:

- `route change` from On-link to a gateway, and the exact text when deleting a missing route or adding a duplicate
  one (they need an administrator console and touch the real table; use a virtual machine).
- `tracert` to an address nobody has on the own cable: the game prints the documented message (host unreachable,
  from the own address), but the Windows 11 used for the checks printed asterisks. The 2-3 card mentions both.
- 1-6: whether a real Windows rejects a route through a router when the on-link route of its own network has been
  deleted. The game rejects it; the check cuts the network of the computer, so use a virtual machine.
- `tracert` when the origin has no route, and the exact English messages (this computer only has the Spanish ones).
- `ssh` when a router on the way has a `prohibit`: the game prints `Connection timed out`.
- The `cmd` prompt inside an `ssh` session.
- Forwarding on a real Windows: whether its firewall also blocks the forwarded packets, and the English messages of `netsh`.

- `netsh … set|add|delete address`: the syntax comes from the help of a real Windows 11; its error texts, the mask it
  assumes when none is given and what happens to the other routes were not checked.

## Game rules

- **Goal check** runs after every command against the current state (not against what was typed).
- **Undo** restores the snapshot before the last state-changing command. **Reset** reloads the level.
- **Win**: show the outro card, mark solved, offer next level. (The "N changes vs optimal" score was
  dropped after play-testing: it distracted and was almost always 1. `optimal` in level files is unused.)
- **Tabs** (top bar, one per group of `levels/index.json`): `Academia | Nivel 1 | … | Nivel 7`. The active
  group is highlighted; a ✓ precedes the label when every level of the group is solved. Clicking an open tab
  starts the first unsolved level of that group (or its first level if all are solved); clicking the active tab
  does nothing.
- **Order inside a group**: a level is playable only when every earlier level of its group is solved
  (`isLevelUnlocked`). Locked location dots are dashed and faded, with the tooltip "Supera el reto N para
  desbloquearlo", and do nothing when clicked; starting a locked level (e.g. the last one played, from older
  progress) falls back to the first unsolved level of its group.
- **Unlock rule**: "Academia" (group 0, optional, never gates anything) and "Nivel 1" are always open. Any
  later group opens only when the previous group has at least one level and all of them are solved. A group with
  no levels is "Próximamente" (never playable). Locked and "soon" tabs are greyed out (dashed border, 🔒), keep
  `aria-disabled="true"` and a tooltip ("Supera el <previous tab> para desbloquearlo" / "Próximamente"); clicking
  them does nothing. The game exposes this as `groupState(id)` = `open | locked | soon` and `isGroupUnlocked(id)`;
  `nextLevelId()` and `firstLevelOfNextGroup()` never return a level of a locked or empty group.
- **Location**: second row of the top bar: "Reto N de M: <title>" and one dot per level of the active group
  (filled = solved, ring = current). The dots are buttons: clicking one starts that level.
- Buttons in the tutor panel: *Pista*, *Deshacer*, *Reiniciar*, *Objetivo* (re-show the goal),
  *Introducción* (re-open the intro cards). There is no level menu: navigation is the tabs and the dots.
- **Outro**: when the solve was the first one of the last unsolved level of its group, the card adds
  "¡Has completado <tab>!". If the next group is open, the primary button reads "Ir al <next tab>"; if it is
  "soon" the card says "El siguiente nivel llegará pronto." and shows no next button. Otherwise the primary
  button is "Siguiente reto".

### Goal types (v1)
```json
{ "type": "ping", "from": "A", "to": "10.0.2.20", "via": ["R2"], "notVia": ["R1"] }
{ "type": "routeExists", "host": "A", "dst": "default" }
{ "type": "routeAbsent", "host": "A", "dst": "10.20.0.0/16" }
{ "type": "ruleExists", "host": "rt-habitat", "from": "10.40.0.0/16", "table": "200" }
{ "type": "noPing", "from": "A", "to": "10.0.2.20" }
{ "type": "forwardingOff", "host": "A" }
{ "type": "noLoop", "from": "refugio-srv", "to": ["10.0.1.10", "10.0.1.77"] }
```
```json
{ "type": "maxStaticRoutes", "host": "A", "max": 1, "constraint": true }
```
```json
{ "type": "commandRun", "command": "ip-route-get", "dst": "10.0.2.20" }
{ "type": "commandRun", "command": "ping", "dst": "10.0.2.20", "ok": true }
{ "type": "commandRun", "command": "ip-route-add", "dst": "10.0.2.20", "drop": "blackhole" }
```
```json
{ "type": "maskTried", "min": 26, "max": 26 }
```
`ruleExists` holds while the host has a rule for exactly that `from` and that table, whatever its priority.
`addressExists` and `addressAbsent` take a `host` and an `address` with its mask (`"10.40.2.20/24"`): with another mask it
is another address. `addressExists` with `"only": true` accepts no other address on that host.
`all` holds when every one of its `goals` does: several checks under one line of text.
`maskTried` is met once the player has chosen, with the button of the mask control, a prefix length from `min` to `max`
(both optional); moving the slider is not enough. Reset clears it, undo does not.
`routeAbsent` is met when `host` has no route to `dst` (e.g. the bad route must be deleted, not dodged). With the
optional `gateway`, only a route to `dst` through that gateway counts, so correcting it with `replace` is also accepted.
`noPing` holds while the ping fails, whatever the reason. `noLoop` holds when no packet from `from` to any address of
`to` (one or a list) dies of TTL in a routing loop; every other outcome counts, unreachable included. `forwardingOff` holds when no interface of `host` forwards.
`via`/`notVia` refer to hosts on the **request** path. `maxStaticRoutes` counts routes that are not
`proto kernel`. `commandRun` is the only goal that looks at what the player typed instead of the network
state (accepted exception: in the "Academia" tutorial the thing to learn is the command itself).
`command` is one of `ip-addr`, `ip-route-show`, `ip-rule-show`, `ip-route-get`, `ip-route-add`, `ip-route-del`, `ip-route-replace`,
`tracert`, `traceroute`, `ping`, `ssh`, `exit`; `ok` (optional) asks for a `ping` that was answered; `drop` (optional) is the type of drop route written; `dst` (optional) is the destination
IP of `ip-route-get` / `ping` / `ssh`; `src` (optional) is the `from` of `ip-route-get`; `table` (optional) is the table of `ip-route-show`; `host` (optional) is the host whose console ran it (e.g. `ip route` inside R1). It holds once a matching command has run **successfully** (no usage or parse
error; a ping that fails to reach still counts) since the level was loaded or reset. The shell reports it
with an effect `{ type: 'ran', command, dst, host }`; the game keeps them per level (cleared on load and reset,
not affected by undo). All goals in the list must hold. A goal with `"constraint": true` is a condition that must
not be broken: the tutor lists it apart under "Sin romper esto", ticked (✓) while it holds and red (✗) when
broken, so it can be true from the start without looking like progress.

## UI

- Layout: console on the left (~40% width); on the right, topology on top and tutor below.
- Topology: SVG. Segments are horizontal or vertical bars labelled with the subnet; hosts are figures
  connected to their segments, each link labelled with interface name and IP. Positions come from the level
  file (`pos`, segment `from`/`to` coordinates) — no auto-layout in v1. The console host is highlighted.
- Packet animation after `ping` and `ssh`: a dot travels hop by hop along the request path
  and back along the reply path when it gets back.
- The drawing never says more than the text of the command, in any level. If an error comes back, the dot stops at the
  machine that reports it, with a red mark and a short label (e.g. "ARP sin respuesta", "sin ruta"). If nothing comes
  back (a lost reply, a machine that does not forward; for `ssh`, any "Connection timed out"), the dot disappears on the
  first cable and the origin gets the label "sin respuesta". Every error looks the same (red label with a cross) and sounds
  the same, silence included.
- Hidden machines (`"hidden": true` in the level): until discovered, a host is a dashed "???" box with "sin descubrir"
  under it, the same size for every kind, with dashed cables and no interface or address on its side; a segment whose
  hosts are all hidden is dimmed, dashed and unlabelled. Nothing of its name or addresses is in the page. It is
  discovered when a command shows that it answered (it replies to `ping`, sends the error that `ping` prints, or answers
  `traceroute`) or when it is entered with `ssh`; packets just passing through discover nothing, and solving the level
  discovers everything. The animation reveals it at that moment. Discoveries last until the level is reset or reloaded;
  undo keeps them.
- A `ping` caught in a routing loop shows the TTL left next to the packet ("TTL 57"; it starts at 64 in Linux and 128
  in Windows): two laps of the loop hop by hop, then the other hops in a rush while the number falls to 0.
- `traceroute` and `tracert` draw only what their output says: for each hop a packet leaves the
  origin, reaches the machine that answers and the answer comes back; then that machine gets its hop number. After six
  answers only the numbers keep changing. If nobody answers from some hop on, that packet vanishes at the last machine that
  did, and a label there repeats the first silent line ("salto 2: * * *"). Where the packet or the reply was lost is never shown, because the command does not know.
- `ip route get` sends nothing, so nothing travels: a yellow arrow goes from the machine to the cable of its outgoing
  interface, with a label ("se lo daría a 10.0.1.1", "entrega directa", "sin ruta"). The neighbour is not marked, because
  the command does not know whether it exists. Any change of routes or forwarding removes the arrow.
- Tutor: intro shown as paged cards (Anterior / Siguiente / ¡A jugar!), then the goal list with a tick per
  goal that is currently met; outro card on win.
- Top bar: brand and level tabs on the first row, the location (level title and clickable dots) on the second.
  See "Game rules" for the tab and unlock behaviour.
- Colony map: a "Mapa" button in the top bar opens an overlay (`js/ui/map.js`) with the hand-drawn map of the whole
  colony (`levels/map.json`, one file for every group, so nothing discovered is lost when a new level starts). Every
  node, cable and label lists the level ids that reveal it (`revealedBy`); a solved level reveals every machine it
  shows. Unrevealed machines are dashed "???" boxes and unrevealed cables are dashed, with no addresses. What belongs
  only to groups after the current one is not drawn at all until it is solved, and the drawing is cropped to the rows in use.
  `downIn` lists the group ids in whose story a machine or a cable is switched off: dashed red box, "caído" / "down", faded
  red cables. Each machine has a description (`about`), shown next to it on hover or keyboard focus. Clicking a machine
  keeps its description in the box under the drawing, with its log if it was recovered (marked "registro"). The colour
  legend over the drawing explains only what is on screen, so it gives nothing away. Under the map, the
  diary lists the recovered logs in level order and how many are missing. The logs are read from the level files
  (`log`, `logSource`), never duplicated in the map file. Addresses in the map file are written by hand and must
  match the levels. A new level adds its machines to this file.
- Second part: a "2.ª parte: netpolar" button in the top bar, and another in the final transmission, open a window that says
  what netpolar teaches and that it is in development, with a link to it. Update `sequel.status` in `js/i18n.js` as it grows.
- Story: see "Story" below. A "Historia" button at the right of the top bar reopens it.
- Figures (`js/ui/figures.js`): the outline of a machine says what it is, so it is readable without colour or text.
  Terminal: a monitor with keyboard (green). Router: a low, wide box with lights and two antennas (cyan). Server: a tall rack (amber) with
  the emblem of its colony module. A server that forwards packets keeps its rack, turns cyan and grows side arrows.
  `hk-nodo` and `hk-nodo-2` have their own red outline. White corner brackets and "estás aquí" mark the machine the console is on. In every text the player reads, the word is "terminal", never "consola". A new terminal or a new
  emblem is added to the `MACHINES` table; any other new host is drawn as a router (`forward`) or a plain server.
- The name goes under the figure. `"nameSide": "top"` on a host puts it above (when a link leaves downwards) and
  `"labelSide": "bottom"` on a vertical segment puts the subnet under the bar.
- Sound (`js/sounds.js`): synthesized with Web Audio, no files. `ping` sounds like a submarine sonar
  when the packet leaves (a tone in a long reverberation). A weaker echo sounds when the reply of a ping arrives. When a
  packet is lost there is no echo: the sonar stops dead. Every error, in any command that the drawing shows, plays the same
  two dry pulses. `traceroute` and `tracert` sound like
  an electronic scanner: one sweep, up and down, for each packet that leaves, then two equal high tones when the reply
  arrives. Reading routes or interfaces (`ip route`, `ip addr` and the
  Windows versions) plays an electronic readout of less than half a second. `ip route get` sounds like a query: a rising
  chirp, a short wait and two quick high tones. `ssh` chirps
  like two machines greeting each other while its packet travels, then a rising tone when it gets in or two dry pulses
  when it fails. Solving a level plays three notes. The speaker button of the top bar switches the sound; it starts on
  and the choice is stored in `netlab.sound.v1`.
- Own visual style: cyberpunk (the genre, with original drawings and no downloaded fonts). Black panels separated by a
  dark gutter; each has a frame with a cut corner in its own colour: green console (grey in Windows mode), cyan network,
  magenta explanations, and a yellow line under the top bar. Yellow marks where you are and the main action. The colours
  are variables at the top of `css/style.css`. Keyboard focus stays in the console.

### Addresses from the drawing

Pressing an address or a machine on the drawing writes its IP at the cursor of the terminal, without running the command
(`js/ui/address-picker.js`, the same file in netlab and netpolar).

- A machine with several addresses opens a menu: the game never decides which one is right.
- A network takes its mask only where the command accepts one: `10.0.3.0/24`, or `10.0.3.0 mask 255.255.255.0` in the
  `route add` of Windows.
- It replaces an address just before the cursor, half typed or complete.
- On phones it works only when the command expects an address, like the keypad.

### Phones

Up to 800 px wide with a coarse pointer, in Linux mode only (`applyInputMode` in `js/main.js`); Windows mode keeps the
keyboard and the stacked layout.

- Commands are built by tapping: `ip`, `ping`, `traceroute`… and then the words that may follow. Wrong commands can be
  built and fail with the real error. The first words are always all there, whatever the challenge needs.
- The keypad offers only addresses already in sight (drawing, goal, answers of the terminal), never those of a "???" machine.
- Everything fits in one screen, in this order: goal, drawing, terminal, keypad. The top bar folds into a menu.
- The victory card opens in a window of its own; "Ver resultado" opens it again.
- Held sideways, a phone gets a notice that asks to turn it. It can be dismissed.
- A new Linux command must be added to `js/ui/command-tree.js` too, or phones cannot use it.

## Usage statistics

`js/stats.js` counts hits in GoatCounter (`netlab.goatcounter.com`, dashboard private to its owner) by requesting
its counting endpoint with `sendBeacon`; no third-party script is loaded and no cookies are used.
- One visit (`/`) per page load, and the events `<level id>/<system>/started` and `<level id>/<system>/solved`.
- A level counts as started when it is shown and not yet solved in that system. It counts as solved only if it was
  counted as started since the page loaded, so replays do not distort the comparison. Each one is sent once per load.
- What the player types is never sent. A footer line says what is counted.
- Development copies (localhost and private addresses) send nothing: they write the address with `console.debug`.
- A blocked or failed request never affects the game.

## Level file format

```json
{
  "id": "1-1-first-route",
  "title": "Tu primera ruta",
  "console": "A",
  "segments": [
    { "id": "lan1", "label": "10.0.1.0/24", "from": [80, 120], "to": [380, 120] }
  ],
  "hosts": [
    { "name": "A", "pos": [120, 60], "forward": false,
      "interfaces": [ { "name": "eth0", "address": "10.0.1.10/24", "segment": "lan1" } ],
      "routes": [ "default via 10.0.1.1" ] }
  ],
  "intro": [ { "title": "…", "body": "… (basic HTML: <p>, <code>, <b>, <ul>)" } ],
  "goals": [ { "type": "ping", "from": "A", "to": "10.0.2.20" } ],
  "goalText": [ "Haz que A llegue a 10.0.2.20 con ping." ],
  "hint": "…",
  "task": { "text": "…", "waiting": "…", "done": ["…"] },
  "logTitle": "…",
  "log": "…",
  "outro": "…",
  "optimal": 1
}
```
Static `routes` use the same syntax as `ip route add` arguments, `table` included; connected routes are implicit.
`rules` (optional) are written like `"from 10.40.2.0/24 table 100 priority 200"`: the mask and the priority are mandatory.
`"system": "linux"` (optional) makes a host run Linux also in Windows mode.
A host with `"connectedRoutes": false` starts without the routes of its own networks, as if someone had deleted them (1-6).
A host with `"hidden": true` starts undiscovered: it is drawn as "???" (see "UI").
`task` (optional) is what the player is trying to do in the story: a strip under the title shows `text` and, while the
goals are not met, `waiting` (why it is stuck). When they are met it happens by itself: the strip turns green with the
first line of `done`, and the outro card shows every line of `done`, one after another, then the log, then the lesson.
Undoing the solution makes it stuck again. The player never types a command for the task: only real commands exist.
`log` (optional, basic HTML) is the story fragment shown in the outro card.
`logSource` (optional) names the host the fragment comes from. It gives the log its heading, the same in the card and in
the map (`js/ui/log.js`): "Registro de bitácora de <host> (servidor), obtenido al acceder". Reaching a machine unlocks
its logs.
`logTitle` (optional) is the small title over the text of the log ("Registro recuperado" by default). Level group 1 uses the colony host names and one address plan shared by all its levels
(no address means two different things); each level shows only its part of the colony network.

A level file may carry `"optional": true` (tutorial levels). Their intro pager then shows an extra button
"Ir al <tab of the next group>" (e.g. "Ir al Nivel 1") that starts the first level of the next group in
`levels/index.json` order, when that group is open. On first boot the game still starts at the first level of the index.

### Languages

The top-bar button switches between Spanish and English. It shows the flag and code of the language it leads to
(inline SVG: Windows does not draw emoji flags). The choice is stored in `netlab.language.v1`; Spanish is the default.

- Switching only rewrites texts: routes, ssh sessions, goals, the tutor card and the animation are kept. Lines
  already printed in the console stay in the language they were printed in.
- UI strings live in `js/i18n.js` and are read with `t(key, params)`.
- The files in `levels/` are the only source of networks and goals. `levels/en/` holds texts only, under the same
  file names:
  - `<level id>.json`: `title`, `intro` (`title`, `body`), `goalText`, `hint`, `task`, `logTitle`, `log`, `outro`
  - `index.json`: `groups.<id>` (`tab`, `title`) and `levels.<level id>`
  - `map.json`: `title`, `nodes.<host name>` (only for details that need translating) and `about.<host name>`
  - `story.json` and `ending.json`: `header`, `paragraphs`, `signature`
- A missing file or text shows the Spanish one, and so does a list whose length differs from the Spanish list.
- Host names and command output are never translated, except `help`.
- Workflow: write and approve the Spanish text first, then translate it.

### Level index format (`levels/index.json`)

```json
{ "groups": [
  { "id": "1", "tab": "Nivel 1", "title": "Nivel 1: La tabla de rutas",
    "levels": [ { "id": "1-1-first-route", "title": "Tu primera ruta" } ] },
  { "id": "2", "tab": "Nivel 2", "title": "Nivel 2", "levels": [] }
] }
```
`tab` is the short label shown in the top bar. A group with `"levels": []` is a placeholder shown as
"Próximamente"; levels are listed this way until they are written.

## Story

The campaign has an original backdrop (atmosphere inspired by isolated-colony sci-fi, no borrowed names):
colony Thule-9, a terraforming base on a stormy moon, has been silent for nine days. The player is a
network technician sent by its owner, the Halvorsen-Kade corporation, to rebuild the network and recover
the colony logs. Ending (level 7): a corporate quarantine protocol (`hk-protocolo-7`) cut the colony off
to hide what the prospecting team found; the player was sent to recover the data, not the colonists. There is something
alive under the ice. Two prospectors touched it, had a fever and no longer feel the cold. It is not contagious and HQ knew: it
wants the two of them and means to leave everyone else. All 158 survive: 155 in the shelter, Dr Reyes and the two prospectors.

- The training group ("Academia de entrenamiento", group 0) is outside the story: no `log`, and its wording is
  "Paso N de M" / "Paso completado" / "Siguiente paso" instead of "Reto". The UI detects it via `"optional": true`.
- The opening transmission (`levels/story.json`: `header`, `paragraphs`, `signature`) opens by itself as an
  overlay on the first challenge level (non-optional) reached in each visit, with a "No volver a mostrar" checkbox stored in `localStorage`
  (`netlab.storyHidden.v1`). The "Historia" button reopens it.
  It is written by HQ before the player lands: it only tells what HQ would know and admit, and says that the logs are
  the priority, which HQ repeats in 1-5.
- The final transmission (`levels/ending.json`, same format) is the colony speaking, signed by Okafor. The result card of 7-3 opens it, and
  so does a button in the "Historia" overlay once 7-3 is solved in either system. Whether anyone answers is left open.
- Each challenge level adds one short `log` fragment (1-3 lines) in its outro card. Level 1 ends with the hint that the
  detour route was created by `hk-protocolo-7`; the full truth is kept for level 7.
- Every challenge has a `task` (format in the level file section): want something → the network prevents it → fix it → it
  happens. The log is what turns up on the way, not the prize.
- Rule: the concept drives each level; the story adapts to it, never the other way round.

## Campaign roadmap (approved 2026-12-21, provisional)

Bird's-eye plan for the seven level groups: each one builds on the previous, from one machine outwards.
Concepts may still be retouched when each level is designed in detail.

| Level | Concept | Story beat |
|---|---|---|
| 1 ✓ | The routing table: how a machine picks where to send a packet. | Arrival; the detour route made by `hk-protocolo-7`. |
| 2 | The return path: the reply needs a route too. Moving between machines with `ssh`. | The colonists received HQ's messages, but their replies never left the colony. |
| 3 ✓ | A machine as a router: a normal machine does not forward other hosts' packets until forwarding is turned on. | With rt-principal damaged, the player improvises a router in another module. |
| 4 ✓ | Exploring the network: follow a path nobody has drawn (`traceroute`, reading routers' tables); routing loops and the TTL. Part of the topology starts hidden and appears as it is discovered. | Traffic circling without arriving; someone did it on purpose. |
| 5 | Masks and address plan: correcting a mask, splitting a network, summarising routes. | The shelter learns to depend on nobody: heating, water and air, radio. |
| 6 ✓ | Routing by source (`ip rule`): same destination, different path depending on who sends. Advanced. | Dr. Reyes' clue: medical traffic went through the emergency router. |
| 7 ✓ | Routes that drop on purpose (`blackhole`, `prohibit`): find them, remove them and use them. | The quarantine was built with those routes. The player opens them, and then uses one against HQ. |

Notes: `nmap` and `ip neigh` were dropped: no challenge needs them. Optional idea, not decided:
let the colony map fill in as machines are discovered, not only when levels are solved.

## Level group 0 — "Academia"

Optional tutorial that introduces the commands before the challenges. Seven levels, all `optional`, console on A,
all goals of type `commandRun`, `optimal` 0. One shared small scenario: `lan1 10.0.1.0/24` (A .10, B .20 with
`default via 10.0.1.1`, R1 eth0 .1), `lan2 10.0.2.0/24` (R1 eth1 .1, S .20 with `default via 10.0.2.1`).
A starts with `default via 10.0.1.1`. R1 forwards and has only its connected routes (10.0.3.x is unreachable from R1).

1. **Tus interfaces: ip addr** — read `lo`, `eth0`, `state UP`, `link/ether`, `inet …/24`, `brd`. Goal: `ip-addr`.
2. **Tu tabla: ip route** — the connected route (no `via`) and the default route. Goal: `ip-route-show`.
3. **Preguntar sin enviar: ip route get** — direct (B) vs through R1 (S). Goals: `ip-route-get` to 10.0.1.20 and to 10.0.2.20.
4. **¿Mismo cable o router? La máscara** (`0-6-subnet-mask`) — the mask answers one question: is the destination on my
   network? Same drawing with `10.0.1.0/24` split into two `/25` (A .10, B .20 and R1 .1 / R1 .129 and S .200), so two
   addresses that look alike end up on different sides of the router. Goals: `ip-route-get` / `tracert` to both. No
   binary and no subnet sums: those belong to level 5. Its id is out of order on purpose: ids are the keys of the saved
   progress and of the statistics, so existing ones are never renumbered; the order is the one in `levels/index.json`.
5. **¿Llego? ping** — success output line by line (`ttl=63`), and failure `ping 10.0.3.5` →
   `From 10.0.1.1 icmp_seq=1 Destination Net Unreachable`. Goals: `ping` to 10.0.2.20 and to 10.0.3.5.
6. **Entrar en otra máquina: ssh** (approved 2026-12-21, not implemented) — `ssh 10.0.1.1` from A (prompt becomes
   `root@R1:~#`), `ip route` inside R1 (each machine has its own routing table: R1 sees both connected networks),
   `exit` back to A. Goals: `ssh` to 10.0.1.1; `ip-route-show` with `host` R1; `exit`. Placed in the Academia so
   level 2 does not introduce a new command and a new concept at once; the multi-hop jump is taught in 2-1.
7. **Seguir el camino: traceroute** (`0-7-traceroute`) — `traceroute` against `ip route get`, one line per hop, and what an
   asterisk means. Its own drawing: A – R1 – R2 – T, with S next to R1, and R2 without a route back to A. Goals:
   `traceroute` / `tracert` to S (answers) and to T (asterisks). In Windows, where step 3 already teaches `tracert`, it is
   only about the asterisks.
8. **Más de una tabla: ip rule** (`0-10-several-tables`) — reading rules and another table, and asking about a packet of
   another host. A and B reach T through R1, which sends A's packets to R3 (table 100) and B's to R2. Goals, all inside R1:
   `ip-rule-show`, `ip-route-show` of table 100, and `ip-route-get` to T from A and from B. Nothing is changed.
9. **Rutas que descartan: blackhole** (`0-11-drop-routes`) — R1 has a `blackhole` for B, a `prohibit` for C and an `unreachable` for D.
   Goals: `ping` the three and compare; `ip-route-show` inside R1; an answered `ping` to B (its route must go); `ip-route-add` of the
   `blackhole` again.

## Level group 1 — "La tabla de rutas"

All levels: console on A; routers forward and already know how to return traffic (that is level 2's topic).

1. **Tu primera ruta** — `lan1 10.0.1.0/24` (A .10, R1 eth0 .1), `lan2 10.0.2.0/24` (R1 eth1 .1, S .20).
   A has only its connected route. S: `default via 10.0.2.1`. Goal: ping A→10.0.2.20. Solution:
   `ip route add 10.0.2.0/24 via 10.0.1.1`. Concept: a route says "to reach that network, hand the packet
   to this neighbour"; `via` = the gateway must be on a network you are directly connected to.
2. **La puerta por defecto** — A, R1 as above; R1 also has `eth1 10.0.2.1` (S1 .20), `eth2 10.0.3.1`
   (S2 .30), `eth3 10.0.4.1` (S3 .40); servers default via their R1 address. Goal: ping all three.
   Solution: `ip route add default via 10.0.1.1` (optimal 1; three specific routes also win, with 3).
   Concept: `default` = `0.0.0.0/0`, the shortest prefix, matches everything, used when nothing more specific does.
3. **¿Directo o por router?** — topology of level 1, but A starts with `10.0.2.0/24 dev eth0`.
   Ping gives *Destination Host Unreachable*. Solution: `ip route replace 10.0.2.0/24 via 10.0.1.1`.
   Concept: a route without `via` means "the destination is on this cable, ask for it directly (ARP)";
   with `via`, A asks for the router instead. ARP explained in one plain sentence.
4. **La tabla vacía** (`1-6-empty-table`, played fourth) — muelle-term has its address but an empty table
   (`connectedRoutes: false`). Goal: ping muelle-term → 10.0.6.30 (camaras-srv, next to sensores-srv). Solution:
   `ip route add 10.0.1.0/24 dev eth0`, then the default route through 10.0.1.1 (optimal 2). Concept: a route with
   `via` is only accepted when another route already says how to reach that neighbour. The table must start empty:
   Linux checks this when the route is added, so a default route that already exists keeps working. The id is out of
   order for the same reason as 0-6.
5. **Gana el más específico** — `lan1 10.0.1.0/24`: A .10, R1 .1, R2 .2. `lan9 10.0.9.0/24`: R1 eth1 .1,
   R2 eth1 .2, S .5 (S `default via 10.0.9.2`). `lan2 10.0.2.0/24`: R1 eth2 .1, W .20 (W `default via 10.0.2.1`).
   R2 has `default via 10.0.9.1`. A starts with `default via 10.0.1.1`. Goals: ping 10.0.9.5 via R2;
   ping 10.0.2.20; `routeExists default` on A. Solution: `ip route add 10.0.9.0/24 via 10.0.1.2`
   (or `10.0.9.5/32`). Concept: longest prefix match.
6. **El desvío misterioso** — `lan1 10.0.1.0/24`: A .10, R1 .1, R2 .2. R1 eth1 `10.20.1.1/24` with S1 .10;
   R2 eth1 `10.20.2.1/24` with S2 .10. S1/S2 default via their router. R1 and R2 have no route to each
   other's server LAN (only connected + nothing else). A starts with `default via 10.0.1.1`,
   `10.20.0.0/16 via 10.0.1.2`, `10.20.2.0/24 via 10.0.1.2`. Ping S1 fails with
   `From 10.0.1.2 … Destination Net Unreachable`. Goals: ping 10.20.1.10 and ping 10.20.2.10.
   Solution: `ip route del 10.20.0.0/16` (optimal 1). Concept: diagnose with `ip route get`, then remove
   the route that hijacks traffic.

Intro cards for each level (2-4 cards, Spanish): concept in plain words, an analogy, a tiny example of the
command, and what to look at in the drawing. Explain every technical term the first time it appears
(prefix, mask, gateway, ARP, ICMP…). Outro: one sentence of "what you just learned".

**Tasks.** The question of the group: where is everybody?

| # | Task | What happens |
|---|---|---|
| 1 | Open the dock gate | It opens; nobody is waiting |
| 2 | Roll call in habitat, laboratory and maintenance | 0 answers of 158 |
| 3 | Look for movement with the outer sensors | Movement in the north sector |
| 4 | Download the image of the outdoor camera (1-6) | Two people walking north without outdoor suits; someone emptied the terminal's table meanwhile |
| 5 | Locate the wristbands of the two feverish prospectors (log of 1-2) | Last position: north sector |
| 6 | Report to HQ through the antenna | HQ replies "the logs are the priority" and does not ask about the colonists: a hint of the ending, not to be confirmed before level 7 |

## Level group 2 — "El camino de vuelta" (approved 2026-12-21, not implemented)

**Concept.** A ping is a round trip: the destination and every router on the way back need a route to the
sender. If they lack one, the request arrives and the reply is lost (from the sender's side, a silent 100% loss).
Corollary taught in 2-1: `ssh` is a round trip too, so a machine that cannot answer cannot be entered directly;
the technician enters a neighbour that reaches it and **jumps** from there. `ssh`/`exit` themselves are taught in
Academia step 6; 2-1 carries a short reminder card ("`ssh` para entrar, `exit` para salir; está en la Academia, paso 6").

**Story.** The player heads to the north sector (sensores-srv reported movement there; the prospecting team
worked there), behind its own router. The colonists received every HQ message and answered, but no reply left
the colony: the level's concept told as story.
Continuity: hab-srv answered pings in level 1 (1-2, 1-4) and is mute in 2-1. The first card of 2-1 uses this
as its hook ("Tú no has tocado esa máquina. Alguien, o algo, sí."): the network changes while the player is inside.
Later levels must respect this thread; who or what does it stays unexplained until level 7.

Tasks. The question of the group: what happened in the north?

| # | Task | What happens |
|---|---|---|
| 1 | Call the habitat over the loudspeakers (the message arrives, the confirmation does not: the concept as story) | Played; the microphones pick up silence |
| 2 | Open the north store | 0 of 12 samples left. Open thread: who took them |
| 3 | Connect to the camera at the dig | The shaft is open, then the signal is lost: it leads to the blackout of 3-1 |

**Address additions** (colony plan; no clash with level 1):

| Network | Prefix | Machines |
|---|---|---|
| North link (between routers) | 10.0.7.0/24 | rt-principal .1 (new eth8), rt-norte .2 |
| North: sample store | 10.30.1.0/24 | rt-norte .1 (eth1), muestras-srv .20 |
| North: prospecting post | 10.30.2.0/24 | rt-norte .1 (eth2), prosp-srv .20 |

rt-norte interfaces: eth0 north link, eth1 sample store, eth2 prospecting post. 10.30.0.0/16 is reserved for the
whole north sector. 10.30.2.254 is reserved as "the retired old gateway of the prospecting post": no machine
has it and it may not be reused. hab-srv (10.0.3.20, already in the plan) is first reached here.

**Logs** (Spanish, final wording approved):
- hab-srv, día 51: «Recibimos cada mensaje de la sede. Contestamos a todos. Ninguna respuesta salió de la colonia.»
- muestras-srv, día 53: «Llegan al almacén norte las muestras de la lanzadera, las que no constan en el inventario. Desde hoy, el personal de la colonia no puede entrar. Solo tienen acceso los bots de la sede. El último en abrir la puerta fue `hk-protocolo-7`.»
- prosp-srv, día 55 (last entry of the prospecting team): «Lo que hay bajo el hielo no es mineral. La sede
  ordena sellar el sector norte y no comunicarlo.»

**Challenges.** All: console on muelle-term (10.0.1.10, `default via 10.0.1.1`); the goal is a ping **from
muelle-term** (a ping from another machine does not count, and the goal text says so). Each level shows only
its part of the network.

1. **La respuesta perdida** — dock + habitat. hab-srv has only its connected route. Ping from muelle-term to
   10.0.3.20 loses every reply silently; `ssh 10.0.3.20` times out. From rt-principal, hab-srv answers (same
   cable). Solution: `ssh 10.0.1.1`, `ssh 10.0.3.20`, `ip route add default via 10.0.3.1`. Goal: ping
   muelle-term → 10.0.3.20. Log: hab-srv.
2. **Un router que no sabe volver** — dock + north link + sample store. rt-principal has
   `10.30.0.0/16 via 10.0.7.2`; muestras-srv has `default via 10.30.1.1`; rt-norte has only connected routes,
   so the reply dies in the middle router. Direct `ssh` to rt-norte times out. Solution: jump
   rt-principal → rt-norte, then `ip route add default via 10.0.7.1` (or `10.0.0.0/16 via 10.0.7.1`). Goal: ping
   muelle-term → 10.30.1.20. Log: muestras-srv.
3. **La vuelta secuestrada** — dock + north link + prospecting post. rt-norte already has `default via 10.0.7.1`
   (so muelle-term can `ssh` into it directly). prosp-srv has `default via 10.30.2.1` plus
   `10.0.0.0/16 via 10.30.2.254`, which wins by longest prefix match and sends replies to a gateway nobody
   answers (ARP fails). Solution: reach prosp-srv from rt-norte, diagnose with `ip route get 10.0.1.10`,
   `ip route del 10.0.0.0/16` or `ip route replace 10.0.0.0/16 via 10.30.2.1` (accepted after play-testing: it
   corrects the bad route; covering it with a more specific one does not count). Goals: ping muelle-term →
   10.30.2.20; `routeAbsent` prosp-srv `10.0.0.0/16` with `gateway` 10.30.2.254. Log: prosp-srv.

Difficulty grows from one jump to two, and the fault moves from the far end (2-1) to the middle router (2-2) to a
trap that reviews level 1 (2-3). Risk to watch in play-testing: if 2-1 still feels heavy, split it.

**Engine and UI work** (to be planned separately): `ssh`/`exit` in `js/shell/linux.js` with a stack of hosts
(see "Linux dialect"); reachability for `ssh` reuses the ping logic from the current host; the topology
highlights the host the console is on; Reset returns the console to the level's `console` host (proposed: Undo
restores routing state only and leaves the console where it is); `commandRun` gains `ssh`, `exit` and `host`
for Academia 0-5; new group 2 entries in `levels/index.json` and the colony map.

## Level group 3 — "Hacer de router" (implemented 2026-12-22)

**Concept.** A route says which way; forwarding decides whether the machine in the middle passes the packet on. It is
off by default in Linux and Windows, and a machine with it off still answers what is addressed to it. Do not say
"redirect": the levels say *reenviar* / *forward*.

**Story.** rt-principal and rt-emergencia go dark right after 2-3 (both `downIn` group 3 on the map), so only the machines on the dock cable are reachable. Some of them
have a second cable towards another module. The player improvises routers, then finds that `hk-protocolo-7` did the same.
Tasks, each one leading to the next:

| # | Task | What happens |
|---|---|---|
| 1 | Download the duty log of mant-srv | It downloads, cut off mid-sentence |
| 2 | Start the backup generator | The lights come back; the panel shows the habitat at 0 % and the north sector at 94 % |
| 3 | Give the habitat its power back, which hk-nodo keeps overriding | It lasts, and the habitat's power use starts rising |

Open thread for group 4: what is using power in the habitat.

**Address additions:**

| Network | Prefix | Machines |
|---|---|---|
| Dock | 10.0.1.0/24 | taller-srv .40, invernadero-srv .50, esclusa-srv .60 (eth0 of each) |
| Maintenance | 10.0.5.0/24 | taller-srv .40 (eth1), mant-srv .20 (from level 1) |
| Power plant | 10.0.8.0/24 | invernadero-srv .50 (eth1), energia-srv .20; .1 was rt-principal, now off |
| North: sealed sector | 10.30.3.0/24 | esclusa-srv .1 (eth1), hk-nodo .66 |

**Challenges.** All: console on muelle-term.

1. **Dos puertas, ningún paso** — every route is in place and taller-srv does not forward. Solution: `ssh 10.0.1.40`
   and turn forwarding on. Goal: ping muelle-term → 10.0.5.20. Log: mant-srv, day 56 (cut off on purpose).
2. **Un router improvisado** — nothing is prepared: route on muelle-term, forwarding on invernadero-srv, and the default
   route of energia-srv, which still points to the dead router. Goal: ping muelle-term → 10.0.8.20. Log: energia-srv,
   day 57. The error changes from "host unreachable" to silence once the way there is fixed.
3. **La puerta que nadie abrió** — esclusa-srv forwards between the sealed sector and the colony. Goals: `noPing`
   hk-nodo → 10.0.8.20 and `forwardingOff` esclusa-srv, so deleting a route elsewhere is not enough; constraint: ping
   muelle-term → 10.0.8.20, so turning off invernadero-srv is not the answer. Log: esclusa-srv, day 58.

## Level group 4 — exploring the network (implemented)

The three challenges are agreed with Unai (2026-12-25). The question of the group: who is using power in the habitat?

**The habitat.** One building, one network (10.0.3.0/24) with two entrances: rt-principal, off since group 3, and
rt-habitat, a backup entrance that had no power until 3-3 gave it back. Three zones:

| Zone | Router | Machines |
|---|---|---|
| Common area | none, on the habitat cable | hab-srv (loudspeakers, roll call, messages with HQ) |
| Services | rt-servicios | clima-srv (heating), viveres-srv (food store) |
| Shelter, for emergencies such as storms; not the usual bedrooms | rt-refugio | refugio-srv |

hab-srv is on the colony map but not in the drawings of the challenges. On the map the habitat is a block of its own,
with hab-srv in it.

| Network | Prefix | Machines |
|---|---|---|
| Dock | 10.0.1.0/24 | rt-habitat .3 (eth0) |
| Habitat | 10.0.3.0/24 | rt-habitat .2 (eth1), rt-servicios .3 (eth0); hab-srv .20 and rt-principal .1 already exist |
| Habitat | 10.0.3.0/24 | rt-refugio .4 (eth0) |
| Shelter | 10.40.2.0/24 | rt-refugio .1 (eth1), refugio-srv .20 |
| Services: heating | 10.40.1.0/24 | rt-servicios .1 (eth1), clima-srv .20 |
| Services: link to the food store | 10.40.4.0/24 | rt-servicios .1 (eth2), rt-viveres .2 (eth0) |
| Services: food store | 10.40.3.0/24 | rt-viveres .1 (eth1), viveres-srv .20 |

10.40.0.0/16 is reserved for the inner zones of the habitat, as 10.30.0.0/16 is for the north sector.

**4-1. Sin plano** — the first hop of `traceroute` that does not answer is where to look.
- Task: read the heating panel (clima-srv) to find out what is using power in the habitat. Result: the heating is on in
  one room only, the shelter.
- Fault: rt-servicios has no route back to the dock, so the ping is lost in silence. `traceroute` shows rt-habitat and
  then asterisks. The table of rt-habitat gives the address of the next router (10.0.3.3), and the player jumps to it.
- Fix: on rt-servicios, a default route via 10.0.3.2 or a route to 10.0.1.0/24 via 10.0.3.2. The repair repeats 2-2 on
  purpose: what is new is finding the fault.
- Undiscovered machines are drawn as "???" boxes and appear when they answer or are entered. The packet animation must
  stop at the last known machine; otherwise the drawing gives the answer away.
- The TTL is not explained here: it is left for 4-2.

**4-2. El paquete que da vueltas** — two routers that hand each other the same packet are a loop; the TTL, the hop counter
of every packet, is what stops it.
- Task: check the food reserves (viveres-srv): if there is somebody in the shelter, they have to eat. Result: "Cada día
  salen raciones. La última salida es de hoy". No figure on purpose, so the number of survivors stays open.
- Fault: rt-habitat sends 10.40.3.0/24 to rt-servicios, which has no route to it and sends it back with its default
  route, the one 4-1 needed. An oversight, not sabotage. `ping` answers `Time to live exceeded` and `traceroute`
  alternates the same two machines.
- Fix: on rt-servicios, a route to 10.40.3.0/24 via 10.40.4.2.
- The whole network is drawn from the start. The animation shows a few laps with the counter next to the packet, then
  the number runs down quickly to zero: the real path has more than 60 hops.

**4-3. La respuesta atrapada** — the way back can differ from the way there: when a reply is lost, follow it from the other
end.
- Task: call the shelter (refugio-srv). The call rings and no answer comes back. Result: the answer arrives, and it says
  "No arregles la red".
- Fault: a loop on the way back only. rt-refugio has `default via 10.0.3.3` (rt-servicios), and rt-servicios has
  `10.0.1.0/24 via 10.0.3.4`. The ping is silent, because the "time exceeded" notice goes to refugio-srv, which sent the
  reply. From the terminal `traceroute` looks like 4-1 (rt-habitat, then asterisks), but this time the router does have a
  route back. `traceroute 10.0.1.10` from refugio-srv shows the loop. From rt-refugio it does not: its own packet comes
  back to it and is dropped. No new command.
- The loop is not there in 4-1 and 4-2: somebody sets it while the player works (day 59 is today), so the heating and
  the food store go quiet too. The first card says so.
- Fix: the default route of rt-refugio via 10.0.3.2, or deleting or correcting the route of rt-servicios. A narrower route
  for the terminal alone does not count, so a goal must check that no other dock address loops.
- rt-refugio and refugio-srv start hidden, so the drawing does not show the loop too early.
- Author of the loop: the colonists, to hide. It traps just the replies that go to the dock, where anyone from outside
  arrives. It is the first sabotage that is not HQ's, and the player has just undone it. Log of refugio-srv, day 59: «Hemos
  puesto dos routers a mirarse. Mientras nuestras respuestas den vueltas, nadie que llegue por el muelle podrá entrar
  aquí». It confirms there are survivors, but not how many nor what they hide from: that is kept for group 7.

**New tools.** The Academia is optional, so no challenge may depend on it: the challenge explains the minimum of its new
tool and links to the full explanation. For `traceroute` that is a card in 4-1 (Windows: `tracert`) and a new Academia
step 7, which also compares it with `ip route get` in Linux. The link is
`<button type="button" class="card-link" data-level="0-7-traceroute">…</button>` inside the body of an intro card. It opens the
step even if the ones before it are not done, and asks first when the challenge has changes and is not solved, because it
starts again on the way back. During the visit a button returns to the same card. The `ssh` reminder of 2-1 uses it too.

## Level group 5 — masks and address plan (approved 2026-12-26)

The player is a computer science student, so binary is assumed; the bits are always shown. Describe the challenges to Unai
with machines, symptoms and commands, without analogies.

**Mask control** (`js/ui/mask-lab.js`). A slider moves the mask; the bits of each address change colour and the network each
one falls in is redrawn. It never changes the lab. A level shows it with
`"maskLab": { "start": 16, "verdict": true, "addresses": [{ "name": "A", "ip": "192.168.1.40" }] }`. `verdict` says in words
whether the addresses share a network: only in the Academia, because in a challenge the player has to tell; there the
control is folded under "Probar máscaras" and has no button to choose. While it is on
screen the diagram shrinks, and on phones the terminal is hidden.

**Academia.** Two steps after 0-6: 0-8 "La máscara, bit a bit" (binary and the control) and 0-9 "Poner y quitar direcciones"
(`ip addr add` / `del`, the only new command). A solved level stays open when a new one is added before it.

| | 5-1 | 5-2 | 5-3 |
|---|---|---|---|
| Task | Handle the heating from the shelter | Water and air controls talk to each other | The radio reaches four networks of the habitat |
| Fault | refugio-srv is 10.40.2.20/16, so it looks for clima-srv (10.40.1.20) on its own cable | The water uses the whole 10.40.5.0/24 (rt-refugio eth2 .1, agua-srv .20); aire-srv is 10.40.5.200/25 with gateway .129, and rt-refugio eth3 has no address | radio-srv (10.0.1.70) takes only one more route; its default goes via rt-tunel (10.0.1.80) |
| Fix | /24, the mask of its router | rt-refugio eth2 and agua-srv to /25, and 10.40.5.129/25 on eth3 | 10.40.0.0/21 via 10.0.1.3 |
| Not valid | A route that dodges the fault; /23 | Leaving the router or agua-srv in /24 | /20 or shorter: it takes the traffic of salida-srv (10.40.8.20, behind rt-tunel); /22 leaves out 10.40.4.0 and 10.40.5.0 |

- The four networks of 5-3 are 10.40.1.0, .2.0, .4.0 and .5.0 (/24); pinging the addresses of rt-servicios and rt-refugio on
  them is enough, so the servers behind are not drawn: each of those cables is a short bar without a label. All the faults and fixes above were checked with the engine.
- In 5-3 the default route of radio-srv must stay on rt-tunel. Otherwise the player could swap it for rt-habitat and add
  one route for the tunnel, with nothing summarised.
- aire-srv comes with its address: a machine without one cannot be entered to give it one.
- Deleting the only address of the machine entered with ssh closes the connection, as in reality. 5-1 warns to add the new
  one first; after undo, enter again.
- **Changing addresses in Linux.** An interface holds none, one or several (a level leaves `address` out for none). Adding
  one adds the route of its network. Removing the last one removes every route of the interface, as the kernel does. When
  an address with others in its network goes, the next one inherits the route, as in systems with systemd.
- A session opened through an address that is removed closes, with those opened from it. Undo brings the network back, not
  the session.
- Colony map: agua-srv and aire-srv hang from rt-refugio, radio-srv from the dock cable, and rt-tunel leads to salida-srv.
  rt-principal and rt-emergencia are still down (`downIn` group 5).
- Logs (draft): rt-refugio, day 54 («Hemos traído este router del almacén. La sede no lo tiene en su inventario»); aire-srv,
  day 56 («Filtros cambiados. El aire del refugio ya no se mezcla con el del resto de la colonia»); radio-srv, day 58
  («Hemos probado la radio. Se oye a alguien, y no es la sede»): group 6 follows this up.

## Level group 6 — routing by source (approved 2026-12-27)

Everything is fixed on rt-habitat (10.0.1.3), which both refugio-srv (10.40.2.20) and clima-srv (10.40.1.20) cross.

**New network.** 10.50.0.0/16 is kept for what lies outside the colony. 10.50.1.0/24 is the field hospital: hospital-srv .20,
rt-tunel .1 and rt-emergencia .2. hospital-srv answers the shelter (10.40.2.0/24) through rt-emergencia and everyone else through rt-tunel.

| | 6-1 | 6-2 | 6-3 |
|---|---|---|---|
| Task | Call the hospital from the shelter without using the tunnel | Turn up the heating in the shelter | Get the call out of the tunnel again |
| Fault | main sends everyone through rt-tunel; table 100 (via rt-emergencia) is ready but no rule uses it | Table 100 now has a default route, so the shelter's packets to clima-srv go to rt-emergencia and loop | A rule for the whole habitat (10.40.0.0/16, table 200, priority 100) is read before the shelter's (priority 200) |
| Fix | `ip rule add from 10.40.2.0/24 table 100` | `ip route add 10.40.1.0/24 via 10.0.3.3 table 100` | Delete the shelter's rule and add it with a number below 100 |
| Also valid | The rule only for 10.40.2.20 | A rule `to 10.40.0.0/16 table main` read before; specific routes instead of the default one | Adding the rule again without priority; moving the general rule after |
| Not valid | Changing the route in main: it moves clima-srv too | Deleting the rule or the default route; a direct route on rt-refugio, which skips rt-habitat | Deleting the general rule; changing table 200 |

- All of these were checked with the engine, and also every route change, alone and in pairs, on any machine: none dodges the rules.
- Story: the voice of 5-3 is Dr Reyes, at a field hospital beyond the tunnel with the two prospectors who left without suits. 6-1 says it in
  full (who she is, the infirmary note, why not the tunnel) so nobody has to remember level 1. The shelter runs rt-emergencia on a
  battery, only for medical traffic. She stays away because it may be contagious. The quarantine is not mentioned: it is for group 7.
- Logs: hospital-srv, day 52 (she found them); rt-emergencia, day 51 (HQ reads what crosses the main router); hospital-srv, day 60 (HQ has
  called and asked how many they are): group 7 must follow this up.
- Colony map: hospital-srv hangs from rt-tunel and, with an emergency cable, from rt-emergencia. rt-principal is still down (`downIn` group 6); rt-emergencia is not.

## Level group 7 — routes that drop (approved 2026-12-27)

| | 7-1 | 7-2 | 7-3 |
|---|---|---|---|
| Task | Turn on the heating of the field hospital | Open the dock gate from the habitat | Broadcast over the long-range antenna |
| Fault | rt-tunel has `blackhole 10.50.1.20` | rt-habitat has `prohibit 10.0.2.0/24` and rt-principal `prohibit 10.0.3.20`, which drops the replies | hk-nodo-2 reaches antena-srv and cancels every broadcast |
| Symptom | No reply and no error; `traceroute` stops at rt-habitat | First a notice; after the first fix, only silence. The second notice is seen from muelle-ctl | None: the network works |
| Fix | `ip route del 10.50.1.20` | Delete both | `ip route add blackhole 10.30.1.0/24` on rt-principal |
| Also valid | A normal route in its place | The same | Only 10.30.1.66; the other two types; the same cut on another machine of the way |
| Not valid | Changing the type; a detour | Deleting only one | Deleting or dropping 10.30.0.0/16, or dropping the antenna: they cut prosp-srv too. Touching hk-nodo-2 |

- **New machine.** hk-nodo-2 (10.30.1.66), owned by HQ, is in the north store on the cable of muestras-srv. hk-nodo (level 3) stays behind the airlock.
- The north has one way to the antenna, through rt-norte and rt-principal, so the general route cannot be removed: the player has to cut a piece out of it.
- Logs: rt-tunel, day 51 (the order to cut every reply and record it as a fault); rt-principal, day 60 (the asset is 2 people, the witnesses 156);
  antena-srv (the return of the player is not planned).
- Colony map: rt-principal is up again, except its direct cable to the habitat. rt-emergencia has run out of battery and is down, with its cables.
