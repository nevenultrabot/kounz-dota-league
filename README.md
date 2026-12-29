# Kounzliga

**A Dota 2 inhouse league for friends who play against each other in the evenings.**

[kounzliga.up.railway.app](https://kounzliga.up.railway.app)

Kounzliga gets the group together for private 5v5 matches. Sign in with Steam and join the queue. Once ten players are in, everyone accepts the match and votes for a game mode. A bot creates the lobby in Dota 2, and after the game the result goes into the league table.

### For players

- Steam sign-in, no new password
- Live match queue, with a sound and a notification when a match is ready
- Game mode vote: Captains Draft, Single Draft or All Pick
- Captains Draft: the two players with the highest Dota MMR pick teams in 1-2-2-2-1 order
- Single Draft and All Pick: random teams, balanced by Dota MMR
- Lobby invites sent directly in Dota 2
- League table and player profiles with match history

### For admins

- Remove players from the queue and ban them, from one hour to permanently
- Decide or cancel a match
- Correct an old result, with league MMR recalculated automatically
- Confirm the Dota MMR that players report when they first join

### Two kinds of MMR

- **Dota MMR** is the player's real rating. It is used to choose captains and balance teams.
- **League MMR** starts at 1000 for everyone and decides the league table. The weaker team gains more for a win, the stronger team gains less.

### Try it locally

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
npm install
npm run demo
```

Then open http://localhost:3000. The demo lets you fill the queue with simulated players and does not need Steam. The interface is in Serbian.

---

Built with Node.js, Express and SQLite, hosted on Railway. More documentation, in Serbian: [setup guide](UPUTSTVO.md), [architecture](ARHITEKTURA.md)
