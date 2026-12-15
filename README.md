# zonewatch-action

[![symlink.online: TLS 87 days, DMARC p=none](https://zonewatch.symlink.online/badge/symlink.online.svg)](https://zonewatch.symlink.online/report/symlink.online)

A GitHub Action that checks your domains before something lapses:

- **Domain expiry**: the registration expiry date, from the registry's RDAP service.
- **SSL/TLS certificate expiry**: the certificate served on port 443.
- **SPF**: a `v=spf1` TXT record at the domain.
- **DMARC**: a `v=DMARC1` TXT record at `_dmarc.<domain>`.

It writes a table to the job summary and fails the job when a domain or certificate is about to expire. It is free and
needs no account, no API key and no secrets.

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

| Input       | Required | Default                | Description                                                                                         |
| ----------- | -------- | ---------------------- | --------------------------------------------------------------------------------------------------- |
| `domains`   | yes      |                        | Domains to check, separated by newlines or commas. Use bare names such as `example.com`, not URLs.  |
| `warn-days` | no       | `30`                   | Warn when a domain or certificate expires in this many days or fewer.                               |
| `fail-days` | no       | `7`                    | Fail the job when a domain or certificate expires in this many days or fewer, or has expired.       |
| `checks`    | no       | `expiry,tls,spf,dmarc` | Which checks to run: any of `expiry`, `tls`, `spf`, `dmarc`, separated by commas or spaces.         |

Only checking certificates on a few hostnames:

```yaml
      - uses: kimoribot/zonewatch-action@v1
        with:
          domains: www.example.com, api.example.com
          checks: tls
```

## What passes, warns and fails

| Check           | OK                         | Warning (job still passes)  | Failure (job fails)                     |
| --------------- | -------------------------- | --------------------------- | --------------------------------------- |
| Domain expiry   | more than `warn-days` left | `warn-days` or fewer left   | `fail-days` or fewer left, or expired   |
| TLS certificate | more than `warn-days` left | `warn-days` or fewer left   | `fail-days` or fewer left, or expired   |
| SPF             | exactly one record         | no record, or more than one | never                                   |
| DMARC           | exactly one record         | no record, or more than one | never                                   |

- **Missing SPF or DMARC is a warning, not a failure.** Not every domain sends mail, and an expiry checker should not
  break your build over mail settings. The warning shows in the summary and as an annotation on the run.
- **Unknown** means a check could not be done: the registry does not publish an expiry date, the RDAP server or DNS
  did not answer, or nothing answered on port 443. Unknown results are listed with the reason and never fail the job.
- Days left are counted in whole days, rounded down.

Example job summary:

| Domain      | Domain expiry                  | TLS certificate               | SPF        | DMARC         | Status     |
| ----------- | ------------------------------ | ----------------------------- | ---------- | ------------- | ---------- |
| example.com | ✅ 2027-08-13 (246 days left)  | ✅ 2027-02-08 (60 days left)  | ✅ present | ✅ p=reject   | ✅ OK      |
| example.org | ⚠️ 2026-12-30 (20 days left)   | ✅ 2027-02-28 (80 days left)  | ✅ present | ⚠️ missing    | ⚠️ Warning |
| example.dev | ❔ unknown                     | ❌ 2026-12-13 (3 days left)   | ✅ present | ✅ p=none     | ❌ Fail    |

## Honest limits

- **It sends no data to Zonewatch and needs no secrets.** It is a standalone checker. The only connections it makes are
  to `data.iana.org` (the RDAP server list), your domain's registry RDAP server, your runner's DNS resolver, and each
  domain on port 443.
- **RDAP coverage varies by TLD.** Some registries have no RDAP service, and some omit the expiry date from their RDAP
  answers. Those domains show "unknown" for domain expiry.
- **Domain expiry needs the registered domain** (`example.com`), not a subdomain. The registry has no record for
  `www.example.com`.
- **The TLS check reads the expiry date only.** It does not check the certificate chain or hostname match. It connects
  to the name exactly as given, on port 443, and sees whichever server answers that one connection; if your apex
  domain does not serve HTTPS, list `www.example.com` separately with `checks: tls`.
- **SPF and DMARC are checked for presence only**, not for whether the policy is correct. DMARC is looked up at
  `_dmarc.<domain>` for the exact name given.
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
