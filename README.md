# Sunday School v2

Sunday School is an NFL Rank and File pool. Players rank their straight-up picks by confidence, make File picks on designated games, and spend earned Playoff Bucks on postseason wagers. The app calculates weekly, season, and playoff standings from submissions and ESPN game results.

## Run locally

Use Node.js 24, npm, and an AWS profile with access to the target SST stage. The commands below use `pool-dev` in `us-east-2`. Set `AWS_PROFILE` to your AWS profile name.

```bash
npm ci
export AWS_PROFILE=sundayschool
export AWS_REGION=us-east-2
```

For a new stage, set the webhook secret and choose a setup code. Use the webhook secret when configuring the ESPN monitor. Keep the setup code private and use 12–128 letters, numbers, hyphens, or underscores.

```bash
npx sst secret set EspnWebhookSecret --stage pool-dev
npx sst secret set SignupSetupCode --stage pool-dev
```

```bash
npm run dev -- --stage pool-dev --mode=mono
```

Open the URL printed by Vite, usually `http://localhost:5173`. SST provisions the stage's AWS resources, forwards Lambda requests to your machine, and provides the Cognito IDs and API URLs to Vite. Keep SST running while using the dev stage. If startup fails, add `--print-logs` to the dev command or check `.sst/log/sst.log`.

On a new stage, open the setup screen, enter the stage setup code, and confirm your email. The first account to complete setup becomes the system admin. Signup stays closed until an admin opens it.

## Load ESPN games

The Python monitor runs separately from SST. It tracks delivery in SQLite and sends signed schedule updates and final scores to the ingest API.

From the repo root, create a virtual environment and a local stage configuration.

```bash
python3 -m venv ESPN/venv
source ESPN/venv/bin/activate
python -m pip install -r ESPN/requirements.txt
test -e ESPN/.env.pool-dev || cp ESPN/.env.example ESPN/.env.pool-dev
```

Set these values in `ESPN/.env.pool-dev` before loading it into your shell.

| Variable             | Value                                                                   |
| -------------------- | ----------------------------------------------------------------------- |
| `NFL_NOTIFY_URL`     | The stage's `IngestApiUrl` output with `/internal/espn-ingest` appended |
| `NFL_WEBHOOK_SECRET` | The value of `EspnWebhookSecret` for the same stage                     |
| `NFL_DB_FILE`        | A SQLite path for this stage, such as `nfl_state_pool_dev.db`           |

Use a fresh SQLite path when repopulating a recreated stage so the monitor sends the games again.

```bash
set -a
source ESPN/.env.pool-dev
set +a

# Backfill one season and exit.
python ESPN/nfl_monitor.py 2025
```

The backfill also accepts an inclusive range such as `2023-2025`. Run `python ESPN/nfl_monitor.py` without arguments to monitor the current season continuously. For polling options and the example systemd service, see the [monitor documentation](ESPN/README.md).

## Run the pool

### Invite players

Open **Admin → Settings**, enter an invite code, turn on **Allow new signups**, and save. Copy the code to share it directly or copy the invite link to send by email. The link supplies the invite code automatically. Players who visit the signup form directly can enter the code themselves.

Save a new code to replace the previous one for future signup requests. Turn off **Allow new signups** to close registration while existing accounts can still sign in. Anyone who already started an approved signup can finish registering once signup reopens.

To open signup to anyone, leave **Allow new signups** on and turn off **Require an invite code**. The saved code is available when you turn the requirement back on.

### Regular season

1. Open **Admin → Schedule**, select the season and week, and review the draft created from ESPN data.
2. Configure which games count for Rank or File, add holiday tags where appropriate, and set the submission window. Publishing makes the week available in **Submit Picks**. New ESPN games appear in the admin schedule as unused. Admins can adjust the window or Rank lineup before the Rank deadline and change a File game's inclusion before its kickoff. A Rank lineup change requires players to resubmit Rank picks. Existing File picks for games that remain in File still count.
3. The Rank deadline is the earlier of the configured close time and the first Rank kickoff. Each File game has its own kickoff deadline. The server accepts picks until 10 minutes after the applicable deadline. To use the grace period in the app, open the form before the deadline and keep it open. If ESPN reports a later kickoff for a game, the original cutoff still applies.

**Results** includes the Weekly Leaderboard, Season Leaderboard, Weekly Picks, and Playoffs views. The API recalculates scores from the published schedule, saved picks, and available finals whenever it serves results. Pool members see others’ picks only after the applicable grace period. Admins can see live picks in **Admin → Picks**, including admins whose player status is inactive. Season standings apply missed Rank credit to gaps between a player's first and most recent recorded submissions.

### Playoffs

1. In **Admin → Schedule → Playoffs**, open the round after ESPN confirms its matchups. Enter the circulated home spread for each game. A negative line favors the home team, and zero means pick’em.
2. In the Wild Card round, select any players who dropped out of the pool. Set a betting deadline no later than the first kickoff and publish the round to lock the matchups, spreads, and betting window.
3. Players place straight bets in **Submit Picks → Playoffs**. Four-game parlays are available in the Wild Card and Divisional rounds. Opening Playoff Bucks come from the completed regular season, including the File multipliers. Each later round uses the balance after the preceding round is final.

Players who open the playoff form before the betting deadline and keep it open have up to 10 minutes after the deadline to submit. **Results → Playoffs** reveals straight bets once their games have kicked off and the grace period has ended. Parlays also require all four legs to have kicked off. The leaderboard shows each winner's share of the playoff pot after the Super Bowl.

## Code and tests

| Path                             | Purpose                                                             |
| -------------------------------- | ------------------------------------------------------------------- |
| [`src/`](src/)                   | Vite, React, and Mantine frontend with Cognito sign-in              |
| [`functions/`](functions/)       | API Gateway Lambda handlers and DynamoDB access                     |
| [`types/`](types/)               | Shared Zod schemas, deadline validation, and scoring logic          |
| [`ESPN/`](ESPN/)                 | Python schedule and score monitor                                   |
| [`sst.config.ts`](sst.config.ts) | Stage configuration for Cognito, DynamoDB, APIs, and static hosting |

Run `npm test` for the full Vitest suite or `npm run test:watch` during development. Historical scoring tests replay 18 regular-season weeks and three playoff rounds from the anonymized [2025 fixture](tests/fixtures/2025-season.json). Separate tests cover Super Bowl settlement and tied winners. The test suite runs locally with Node.js.

After initializing the SST stage, run `npm run build` to type-check the app and produce the static bundle. Use `npm run lint` to run ESLint and `npm run format` to format frontend source. Run `npx simple-git-hooks` to install the configured pre-commit hook.

## Deploy

Set the secret for the deployment stage and deploy with SST. This example uses `pool-prod`.

```bash
npx sst secret set EspnWebhookSecret --stage pool-prod
npx sst secret set SignupSetupCode --stage pool-prod
npm run deploy -- --stage pool-prod
```

Open the reported `SiteUrl` to use the deployed app. Configure the persistent ESPN monitor with that stage's `IngestApiUrl`, secret, and SQLite path.

## License

[MIT](LICENSE.txt)
