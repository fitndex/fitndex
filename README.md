# FITNDEX API

Bar velocity from a phone video. Send one set of a squat, bench press or deadlift, and get back each rep's mean
velocity, how far the bar travelled and how long the lift took. No sensor, no tapping, no marking the bar.

```
$ fitndex measure squat.mov --lift squat
squat, 3 reps, plate: default

rep   velocity    travel    time
1     0.62 m/s    0.71 m    1.15 s
2     0.58 m/s    0.71 m    1.22 s
3     0.51 m/s    0.70 m    1.37 s
```

## Quick start

1. **Get a key.** Buy a credit pack at [api.fitndex.com/buy](https://api.fitndex.com/buy), then make your key at
   [api.fitndex.com/key](https://api.fitndex.com/key). We show it once, so keep it somewhere safe.
2. **Install** (Node 20 or newer, no sudo):

   ```
   npm install -g fitndex
   ```

   Or install nothing and put `npx` in front: `npx fitndex measure squat.mov --lift squat`.
3. **Sign in once.** `fitndex login` asks for your key without showing it, and keeps it in a file only you can read.
   `FITNDEX_API_KEY` in the environment is used instead when it is set.
4. **Measure a set.**

   ```
   fitndex measure squat.mov --lift squat
   ```

   If the video looks like a different lift than the one you named, the tool asks which it was. In a script, with
   nobody at the terminal, it prints the question and the command that answers it, and exits with 3.

| Option | What it does |
|---|---|
| `--lift` | `squat`, `bench` or `deadlift` |
| `--plate-mm` | Only when the biggest plate isn't full size: its height, measured, in millimetres |
| `--json` | The API's own answer, for scripts |

| Command | What it does |
|---|---|
| `fitndex answer <set> <lift>` | Says which lift it was, when a set asks |
| `fitndex show <set>` | A set as it is now |
| `fitndex logout` | Forgets the saved key |

## In Claude Code

```
claude mcp add fitndex -- npx -y fitndex mcp
```

Then ask: "Measure the bar velocity in ~/Movies/squat.mov". Claude Code uses the key from `fitndex login`.

In Claude on the web, desktop and phone there is nothing to install: add FITNDEX from Claude's directory and sign in
with your email. New accounts start with 10 free credits.

## The API

Every call goes to `https://api.fitndex.com` with your key:

```
Authorization: Bearer fx_live_...
```

A set takes three calls: make an upload, start the set, then read it until it is done. A fourth comes only when the set
asks which lift it was.

### 1. Make an upload

`POST /v1/uploads`

```
curl -X POST https://api.fitndex.com/v1/uploads \
  -H "Authorization: Bearer $FITNDEX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type": "mov"}'
```

```
{
  "video": "upl_8kQ2mX4vR7nT1wY9pL3s",
  "upload": {
    "method": "PUT",
    "url": "https://...",
    "headers": { "Content-Type": "video/quicktime" }
  },
  "expires_in": 7200,
  "max_bytes": 209715200
}
```

`type` is `mp4` or `mov`. Then send the file to `upload.url` with `upload.method` and `upload.headers`, within two
hours:

```
curl -X PUT "$UPLOAD_URL" \
  -H "Content-Type: video/quicktime" \
  --data-binary @squat.mov
```

If the connection breaks, or the answer is a 5xx, send it again to the same link: a broken try leaves nothing behind.
Allow five tries, waiting 2, 4, 8 and 16 seconds between them. "Already exists" on a later try means an earlier one
arrived.

### 2. Start the set

`POST /v1/sets`

```
curl -X POST https://api.fitndex.com/v1/sets \
  -H "Authorization: Bearer $FITNDEX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"video": "upl_8kQ2mX4vR7nT1wY9pL3s", "lift": "squat"}'
```

```
{
  "id": "set_3fH8wQ1zK6pV9mB2xR5d",
  "status": "queued",
  "lift": "squat",
  "plate_mm": null
}
```

| Field | What it is |
|---|---|
| `video` | The id from step 1 |
| `lift` | `squat`, `bench` or `deadlift` |
| `plate_mm` | Leave it out for full-size plates, the default. If the biggest plate on the bar isn't full size, measure its height and send it in millimetres |

### 3. Read the set

`GET /v1/sets/{id}`

Ask every two seconds until `status` is `done` or `failed`. It goes `queued`, then `running`. The processing time is
20 to 40 seconds for most sets, and longer for a long 4K video or when there is a line.

```
{
  "id": "set_3fH8wQ1zK6pV9mB2xR5d",
  "status": "done",
  "lift": "squat",
  "plate_mm": null,
  "reps": [
    { "mean_m_s": 0.62, "travel_m": 0.71, "time_s": 1.15 },
    { "mean_m_s": 0.58, "travel_m": 0.71, "time_s": 1.22 },
    { "mean_m_s": 0.51, "travel_m": 0.70, "time_s": 1.37 }
  ]
}
```

| Field | What it is |
|---|---|
| `mean_m_s` | The rep's mean velocity on the way up, in metres a second |
| `travel_m` | How far the bar went up, in metres |
| `time_s` | How long the way up took, in seconds |
| `plate_mm` | `null` for the default. The height you sent, when you measured one |

On a deadlift, `travel_m` is how far the plates rise. `time_s` starts when the bar first moves, as the slack comes out, and
`mean_m_s` also counts how far the bar bends before the plates leave the floor. So `travel_m` divided by `time_s` can come
out a little below `mean_m_s`.

A rep that couldn't be measured has `null` in its fields. A set with `lift_check` is asking which lift it was: see step 4.

### 4. Which lift was it

When the video looks like a different lift than the one picked, the set asks. A squat or bench press whose bar starts on
the floor looks like a deadlift. A deadlift whose bar starts at the top looks like a squat or a bench press. And a squat
can look like a bench press by the lifter's position, or the other way round. The set was measured both ways already, so
the answer comes back at once.

The set then has `lift_check`, with a question like "You picked squat. The bar starts on the floor, like a deadlift.
Which lift was it?"

```
"lift_check": {
  "message": "You picked squat. ... Which lift was it?",
  "picked": "squat",
  "we_think": "deadlift",
  "choices": ["deadlift", "squat"]
}
```

| Field | What it is |
|---|---|
| `message` | The question, ready to show |
| `picked` | The lift that was sent |
| `we_think` | The lift the video looks like. `null` when it can't tell a squat from a bench press |
| `choices` | The lifts to offer: our read first, the pick last |

Until it is answered, the set has the numbers of the lift picked. When the lift picked couldn't be measured at all, the
set is `failed`, with `error.code` set to `which_lift` and the question as its message, with no tips: nothing is wrong with the
video.

Answer with one of the `choices`:

`POST /v1/sets/{id}/lift`

```
curl -X POST https://api.fitndex.com/v1/sets/set_3fH8wQ1zK6pV9mB2xR5d/lift \
  -H "Authorization: Bearer $FITNDEX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"lift": "deadlift"}'
```

The answer is the set, as `GET` gives it, with that lift's numbers and without `lift_check`. A set is answered once.
It costs credits only if the lift you answer was measured. A set is charged once: if it was charged for the lift
picked and the lift you answer couldn't be measured, the credits come back.

## The plates

Put at least one full-size plate on each side, standing straight. With bumper plates that is usually 95 lb or more.
10 lb bumpers count too (65 lb on the bar), but they tend to sit loose and lean, so heavier plates work better.

Full-size plates are the default: send nothing. If the biggest plate on the bar isn't full size, measure its height
and send it as `plate_mm`, in millimetres (`--plate-mm` on the command line).

## Filming

Follow these for the best results.

- Film what a coach or judge would see.
- Clip: the whole set in one unedited shot, no cuts or joined clips.
- Camera angle: 45 degrees, from a front corner.
- Camera distance: 10+ feet away.
- Camera height: halfway up the bar's path.
- Lighting: a well-lit area.
- Plates: at least one full-size plate on each end, round face in clear view.
- Lifter: whole body in view, nobody else in the shot.

## A rough view

A set measured from a poor view is still `done`, with its reps, and has a `warning` and `tips` (the list above).
It is charged like any measured set.

```
"warning": {
  "codes": ["too_close"],
  "message": "We measured this set, but the view wasn't clear. ..."
},
"tips": ["Film what a coach or judge would see.", "..."]
```

## A video we can't measure

The set is `failed` and says why, instead of giving a number. It costs nothing, and the message ends by saying so:
"No credits have been consumed." It comes with `tips` too.

```
{
  "id": "set_...",
  "status": "failed",
  "lift": "squat",
  "plate_mm": null,
  "error": {
    "code": "too_close",
    "group": "camera",
    "message": "The camera was too close ... No credits have been consumed."
  },
  "tips": ["Film what a coach or judge would see.", "..."]
}
```

| Code | Group | Message |
|---|---|---|
| `no_bar` | view | No barbell was found in the video. Film from a front corner, at 45 degrees, with the plates in view. |
| `no_reps` | view | A barbell was found but no full rep. Keep the whole rep in the video, start to finish. |
| `no_plate` | view | The plates could not be seen clearly enough to measure. Keep a whole plate in view for the whole rep. |
| `weak_plate` | view | We could not process this video. See best practices below for best results. |
| `weak_path` | camera | We could not process this video. See best practices below for best results. |
| `too_close` | camera | The camera was too close to see the whole lift. Move back to 10+ feet. |
| `camera_moved` | camera | The camera moved during the lift. Set your phone on something that stays still. |
| `other_lifter` | people | Another lifter or bar was in the way. Film with nobody else in the shot. |
| `edited_video` | edited | This video changes scene or joins more than one clip. Send one unedited clip of the whole set. |
| `other_lift` | lift | We measure squat, bench and deadlift for now. |
| `ai_video` | file | This video is labeled as AI-generated. Send a video of a real lift, filmed on a camera. |
| `too_big` | file | The video is too big. Send up to 200 MB, 4K at most. |
| `too_long` | file | The video is too long. Send up to 60 seconds. |
| `not_a_video` | file | This file could not be read as an mp4 or mov video. |
| `which_lift` | | The question from `lift_check`, with no tips. See [Which lift was it](#4-which-lift-was-it) |

`too_big`, `too_long` and `not_a_video` most often come back at once instead, as an HTTP 422 when you start the set
(see [Errors](#errors)).

## Errors

A call that can't be done answers with an HTTP error and `{"error": {"code", "message"}}`.

| HTTP | Code | When |
|---|---|---|
| 400 | `bad_json` | The body isn't JSON, or is over 8 KB |
| 400 | `bad_type`, `bad_video`, `bad_lift`, `bad_plate` | A field isn't right. The message says which and how |
| 401 | `bad_key` | The key is missing or not valid |
| 402 | `no_credits` | Not enough credits left for this video |
| 404 | `no_upload` | No video with that id. Videos are deleted after 24 hours |
| 404 | `no_set`, `not_found` | No set with that id, or nothing at that address |
| 405 | `bad_method` | That address doesn't take that method |
| 409 | `not_uploaded` | The file hasn't arrived at the upload link yet |
| 409 | `not_asked` | Answering which lift it was, for a set with no open question (none asked, or answered already) |
| 409 | `not_measured_as` | Answering with a lift the set wasn't measured as. Send the video again as a new set with that lift |
| 422 | `too_big`, `too_long`, `not_a_video` | Over 200 MB or 4K, over 60 seconds, or not an mp4 or mov |
| 429 | `too_many` | 20 sets are already waiting. Wait for one to finish |
| 500 | `internal` | Something went wrong on our side. Send the set again |

## Limits

mp4 or mov, up to 60 seconds, 200 MB and 4K. Up to 20 sets waiting at a time. The video is deleted after 24 hours.

## Credits

A measured video costs 1 credit per 50 MB or part of it, so 1 to 4. A video that can't be measured costs nothing.
Credits never expire, and one balance works for the API and for FITNDEX in Claude.

| Credits | Launch price | Regular price |
|---|---|---|
| 70 | $5 | $7.70 |
| 150 | $10 | $15 |
| 850 | $50 | $72 |
| 4,800 | $250 | $336 |

Launch prices for the first six months after the API opens, then the regular price. You pay once: no subscription,
nothing renews. A pack can be refunded within 14 days if not one of its credits has been used. Credits are used
oldest first.

## Open source

The `fitndex` tool and the Claude Code connector are open source (MIT) at
[github.com/fitndex/fitndex](https://github.com/fitndex/fitndex). Measuring happens on FITNDEX's servers: the tool sends
the video and reads the answer.
