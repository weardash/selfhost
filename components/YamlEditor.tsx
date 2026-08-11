'use client';

import type { Issue } from '@/lib/validate';

const PLACEHOLDER = `screens:
  - id: home
    root:
      type: column
      children:
        - { type: text, value: "Hello" }`;

export default function YamlEditor({
  yaml,
  onChange,
  issues,
}: {
  yaml: string;
  onChange: (next: string) => void;
  issues: Issue[];
}) {
  return (
    <>
      <textarea
        className='editor'
        spellCheck={false}
        value={yaml}
        placeholder={PLACEHOLDER}
        onChange={(e) => onChange(e.target.value)}
      />
      {issues.length > 0 && (
        <div className='issues'>
          {issues.map((issue, i) => (
            <div key={i} className={issue.severity}>
              {issue.path && <code>{issue.path}</code>} {issue.message}
              {issue.line !== undefined && <em> — line {issue.line}</em>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
