import type { Issue } from '@/src/model';

export function Issues({ issues }: { issues: Issue[] }) {
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const summary = issues.length === 0 ? 'No problems found.' : `${errors.length} ${errors.length === 1 ? 'error' : 'errors'}, ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`;
  return (
    <section className="issues" aria-labelledby="issues-title" data-testid="issues">
      <h3 id="issues-title">Checks against the Sent limits</h3>
      <p className={`issues-summary ${errors.length > 0 ? 'bad' : warnings.length > 0 ? 'warn' : 'good'}`} role="status" data-testid="issues-summary">
        {summary}
      </p>
      {issues.length > 0 && (
        <ul>
          {[...errors, ...warnings].map((issue) => (
            <li key={`${issue.path}:${issue.rule}:${issue.message}`} className={issue.severity} data-testid="issue" data-rule={issue.rule}>
              <span className={`pill ${issue.severity === 'error' ? 'bad' : 'warn'}`}>{issue.severity === 'error' ? 'Error' : 'Warning'}</span> {issue.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
