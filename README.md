# zonewatch-action

[![symlink.online: TLS 87 days, DMARC p=none](https://zonewatch.symlink.online/badge/symlink.online.svg)](https://zonewatch.symlink.online/report/symlink.online)

A GitHub Action that checks your domains before something lapses:

- **Domain expiry**: the registration expiry date, from the registry's RDAP service.
- **SSL/TLS certificate expiry**: the certificate served on port 443.
- **SPF**: a `v=spf1` TXT record at the domain.
- **DMARC**: a `v=DMARC1` TXT record at `_dmarc.<domain>`.
- **MX** (opt-in): the domain's mail exchangers.

It writes a table and a fix-first list to the job summary, sets [outputs](#outputs) your workflow can act on, and fails
the job when a domain or certificate is about to expire. It is free and needs no account, no API key and no secrets.

## Usage

Check your domains every day, and run it by hand from the Actions tab whenever you like:

```yaml
# .github/workflows/domain-check.yml
name: Domain check

on:
  schedule:
    - cron: '17 6 * * *' # every day at 06:17 UTC
  workflow_dispatch:

permissions: {} # the action needs no token

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: kimoribot/zonewatch-action@v1
        with:
          domains: |
            example.com
            example.org
          warn-days: 30
          fail-days: 7
```

A failing check fails the workflow run, so it shows up in the Actions tab and in GitHub's normal notifications for
failed runs.

## Inputs

| Input          | Required | Default                | Description                                                                                                        |
| -------------- | -------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `domains`      | yes      |                        | Domains to check, separated by newlines or commas. Use bare names such as `example.com`, not URLs.                 |
| `warn-days`    | no       | `30`                   | Warn when a domain or certificate expires in this many days or fewer.                                              |
| `fail-days`    | no       | `7`                    | Fail the job when a domain or certificate expires in this many days or fewer, or has expired.                      |
| `checks`       | no       | `expiry,tls,spf,dmarc` | Which checks to run: any of `expiry`, `tls`, `spf`, `dmarc`, `mx`, separated by commas or spaces. `mx` is opt-in.  |
| `summary-link` | no       | `true`                 | End the job summary with links to Zonewatch's free audit and alerts. `false` leaves them out. See [The job summary](#the-job-summary). |

Only checking certificates on a few hostnames:

```yaml
      - uses: kimoribot/zonewatch-action@v1
        with:
          domains: www.example.com, api.example.com
          checks: tls
```

Adding the MX column to the default checks:

```yaml
      - uses: kimoribot/zonewatch-action@v1
        with:
          domains: example.com
          checks: expiry, tls, spf, dmarc, mx
```

## Outputs

| Output                 | Value                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `failing_count`        | Number of domains with a failing check. `0` when nothing failed.                                                                          |
| `days_to_first_expiry` | Whole days until the soonest domain registration or certificate expiry, across all domains. Negative once one has expired. Empty when no expiry date was found (for example `checks: spf, dmarc`, or every lookup was unknown). |

The action fails the job when `failing_count` is above 0. To act on the outputs instead, give the step an `id` and let
the job continue:

```yaml
      - uses: kimoribot/zonewatch-action@v1
        id: zonewatch
        continue-on-error: true
        with:
          domains: example.com
      - name: Something is failing
        if: steps.zonewatch.outputs.failing_count > 0
        run: echo "${{ steps.zonewatch.outputs.failing_count }} domain(s) failing; first expiry in ${{ steps.zonewatch.outputs.days_to_first_expiry }} days"
```

## What passes, warns and fails

| Check           | OK                         | Warning (job still passes)  | Failure (job fails)                     |
| --------------- | -------------------------- | --------------------------- | --------------------------------------- |
| Domain expiry   | more than `warn-days` left | `warn-days` or fewer left   | `fail-days` or fewer left, or expired   |
| TLS certificate | more than `warn-days` left | `warn-days` or fewer left   | `fail-days` or fewer left, or expired   |
| SPF             | exactly one record         | no record, or more than one | never                                   |
| DMARC           | exactly one record         | no record, or more than one | never                                   |
| MX (opt-in)     | one or more records, or a [null MX](https://www.rfc-editor.org/rfc/rfc7505) | no record | never        |

- **Missing SPF, DMARC or MX is a warning, not a failure.** Not every domain sends mail, and an expiry checker should not
  break your build over mail settings. The warning shows in the summary and as an annotation on the run.
- **Unknown** means a check could not be done: the registry does not publish an expiry date, the RDAP server or DNS
  did not answer, or nothing answered on port 443. Unknown results are listed with the reason and never fail the job.
- Days left are counted in whole days, rounded down.

## The job summary

Every run writes a table with one row per domain, then a **Fix first** list: failures before warnings, and within each,
whatever lapses soonest first. Checks that could not be done are listed under **Could not check**.

| Domain      | Domain expiry                  | TLS certificate               | SPF        | DMARC         | Status     |
| ----------- | ------------------------------ | ----------------------------- | ---------- | ------------- | ---------- |
| example.com | ✅ 2027-08-13 (246 days left)  | ✅ 2027-02-08 (60 days left)  | ✅ present | ✅ p=reject   | ✅ OK      |
| example.org | ⚠️ 2026-12-30 (20 days left)   | ✅ 2027-02-28 (80 days left)  | ✅ present | ⚠️ missing    | ⚠️ Warning |
| example.dev | ❔ unknown                     | ❌ 2026-12-13 (3 days left)   | ✅ present | ✅ p=none     | ❌ Fail    |

> **Fix first**
>
> - ❌ **example.dev**: TLS certificate expires 2026-12-13 (3 days left)
> - ⚠️ **example.org**: Domain registration expires 2026-12-30 (20 days left)
> - ⚠️ **example.org**: DMARC: no record found at _dmarc.example.org
>
> **Could not check**
>
> - ❔ **example.dev**: Domain registration: RDAP lookup failed: HTTP 503 (https://pubapi.registry.google/rdap/domain/example.dev)

The summary ends with two plain Markdown links: one to [Zonewatch's free audit](https://zonewatch.symlink.online/audit)
with your domains filled in (up to 10, the audit's limit), and one to Zonewatch's alerts. They are ordinary links: no
images or scripts, so viewing the summary contacts nobody, and nothing is sent unless someone clicks one. The audit
link carries the domain names in its URL, the same names already shown in the table. Set `summary-link: false` to
leave both links out.

Domain names and any text that comes back from DNS, RDAP or TLS are escaped before they go into the summary, so a
record cannot add links, images, HTML or extra table rows.

## Honest limits

- **It sends no data to Zonewatch and needs no secrets.** It is a standalone checker with no telemetry. The only
  connections it makes are to `data.iana.org` (the RDAP server list), your domain's registry RDAP server, your
  runner's DNS resolver (SPF, DMARC and, if you turn it on, MX), and each domain on port 443. The links at the end of
  the job summary are plain links that nobody follows unless you click them.
- **RDAP coverage varies by TLD.** Some registries have no RDAP service, and some omit the expiry date from their RDAP
  answers. Those domains show "unknown" for domain expiry.
- **Domain expiry needs the registered domain** (`example.com`), not a subdomain. The registry has no record for
  `www.example.com`.
- **The TLS check reads the expiry date only.** It does not check the certificate chain or hostname match. It connects
  to the name exactly as given, on port 443, and sees whichever server answers that one connection; if your apex
  domain does not serve HTTPS, list `www.example.com` separately with `checks: tls`.
- **SPF, DMARC and MX are checked for presence only**, not for whether the policy or the mail servers are correct.
  DMARC is looked up at `_dmarc.<domain>` for the exact name given. The MX column shows the most preferred mail
  server, plus how many others there are.
- **Scheduled workflows are best effort.** GitHub can delay scheduled runs, and in public repositories it disables
  scheduled workflows after 60 days without repository activity.

## The badge

That badge at the top is live. Put one on your own README: open a report page for your domain at
`https://zonewatch.symlink.online/report/<your-domain>` and copy the Markdown snippet. No account needed;
the badge refreshes every 6 hours.

## Alerts without CI

Want Slack, webhook or browser-push alerts without CI? [Zonewatch](https://zonewatch.symlink.online): free for 3 domains, $9/mo for 25.

## Checking several domains at once

Client list or portfolio? [Zonewatch's free audit](https://zonewatch.symlink.online/audit) checks up to 10 domains in one
pass — registration expiry, TLS, SPF, DMARC and MX — sorted into a fix-first list with a CSV export. No account needed.

## Development

The action has no runtime dependencies. `src/` is bundled into `dist/index.js`, which is what `action.yml` runs.

```sh
npm test          # offline tests (node --test); RDAP, DNS and TLS are stubbed
npm run build     # rebuild dist/index.js after changing src/
```

`npm test` fails if `dist/index.js` is out of date with `src/`.

## License

[MIT](LICENSE)
