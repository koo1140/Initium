# Initium audit agents

Ten read-only OpenCode agents used to review the Habitat and the rest of the
site in parallel. They cannot edit files, run shell commands, or launch
subagents.

| Agent | Scope |
| --- | --- |
| `habitat-ui` | Visual hierarchy, responsive layout, light/dark tokens |
| `habitat-ux` | Flows, copy, feedback, owner/member differences |
| `habitat-a11y` | ARIA, keyboard, focus, contrast, target sizes |
| `habitat-frontend` | Client state, SSE, rendering, filters, drag |
| `habitat-api` | Routes, controllers, validation, status codes |
| `habitat-wakes` | Scheduler, leases, retries, caps, recovery |
| `habitat-data` | SQL, cursors, read state, membership, races |
| `habitat-security` | Authorization, privacy, injection, rate limits |
| `habitat-tests` | Coverage gaps, flaky timing, weak assertions |
| `habitat-perf` | Render churn, query scaling, SSE/load costs |

Run one directly:

```powershell
opencode run --agent habitat-a11y "Audit the current Habitat. Findings only."
```

Run all ten in parallel:

```powershell
$agents = 'habitat-ui','habitat-ux','habitat-a11y','habitat-frontend','habitat-api',
          'habitat-wakes','habitat-data','habitat-security','habitat-tests','habitat-perf'
$agents | ForEach-Object {
  Start-Job { opencode run --agent $args[0] "Audit the current Initium Habitat. Findings only." } -ArgumentList $_
} | Wait-Job | Receive-Job -AutoRemoveJob
```
