# Members: who is woken when a log is used

Any program that opens a log through `lib/pharos.mjs` wakes four members on it: **panini** (reads), **khora** (perceives), **janus** (cuts clauses) and
**penelope** (judges). Pharos holds none of them and looks for none. You hand them in.

## Set it up

**Not for an Elinor instance.** Her hub runs every part itself, in one order, and clears `PHAROS_MEMBERS`. A roster named for the whole machine puts other checkouts of the parts to work on her log beside her. Not the way to Elinor. Hub: scores-patch-points/elinor (private). Reader: readDocument, reader/reading.js, scores-patch-points/Panini. Map: scores-patch-points/scores-patch-points.

Write a roster file, with the absolute path of each repo's `pharos-member.mjs` and what those members are handed, then name it:

```json
{
  "members": {
    "panini": "<Panini>/pharos-member.mjs",
    "khora": "<khora>/pharos-member.mjs",
    "janus": "<janus>/pharos-member.mjs",
    "penelope": "<penelope>/pharos-member.mjs"
  },
  "env": {
    "KHORA_PRIORS_DIR": "<folder of reader priors>",
    "KHORA_JANUS_HOME": "<janus>",
    "JANUS_ALIASES": "<janus>/native/organs/aliases.mjs",
    "FOLD_SUPPORT_AUX": "<Panini>/tables/support-aux.json",
    "FOLD_MOOD_MARKING": "<Panini>/tables/mood-marking.json",
    "FOLD_HELPER_MOOD": "<Panini>/tables/helper-mood.json"
  }
}
```

```
export PHAROS_MEMBERS=<the roster file>
```

With no `PHAROS_MEMBERS`, a program says once on stderr (and in the chatter trail, where one is kept) that no member is activated. A member missing or failing is a
`member.gap` entry in the log.

## What happens

| entry | who answers | writes |
|---|---|---|
| (the log is opened) | all four | `member.present`, once a log |
| `text` `{ text \| blob, language }` | panini | `panini.read`: the EOT records |
| `panini.read` | khora | `held_text`, `observation`, admissions |
| `observation` | janus | `clause` |
| janus's answer | penelope | why there is nothing to judge |
| `rendering` `{ standard, source, rendering, maker }` | penelope | a verdict against that standard |

Each answer is a `member.reply` naming the entry it answers. A member answers an entry once, never its own, and never one that descends from its own answer.
Only entries made since the members joined a log are answered.

`rendering.source` and `.rendering` are the ids of two `text` entries. A standard is held with penelope's `holdStandard` before the rendering is written.

The members run in their own process, after the log is opened, after appends, and as the program exits. `PHAROS_MEMBERS_WAIT=1` runs them in the
foreground (at open and at exit). `node lib/members-run.mjs <log dir>` runs one turn by hand. `open(name, { members: false })` peeks without waking them.

## Not covered

Programs that write log files without this library, and copies of it (such as `eoql/vendor/lib/pharos.mjs`). A program killed by a signal gets no exit
turn; the next program to open the log runs one.
