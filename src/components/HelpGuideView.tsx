import React, { useState } from 'react';
import { useAppStore } from '../data/store';
import { getMetricTerminology } from '../config/terminology';
import { Icon } from './Icon';

interface GuideSection {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  content: React.ReactNode;
}

export const HelpGuideView: React.FC = () => {
  const { currentUser } = useAppStore();
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);
  const [openId, setOpenId] = useState<string>('bandwidth');

  const sections: GuideSection[] = [
    {
      id: 'bandwidth',
      icon: 'speed',
      title: `How ${metric.singular} Works`,
      subtitle: 'Plan realistic days by combining time and mental effort',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
          <p style={{ margin: 0 }}>
            Every task uses a percentage of your personal daily <strong>{metric.singular}</strong>.
            By default, <strong>{currentUser.bandwidth.dailyActiveHours} active hours = 100%</strong>,
            scaled by how demanding the task feels:
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
            <div className="m3-card" style={{ padding: 10 }}>
              <strong>Low (0.75×)</strong>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Routine / autopilot (1h ≈ 9%)</div>
            </div>
            <div className="m3-card" style={{ padding: 10 }}>
              <strong>Medium (1.0×)</strong>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Standard focus (1h ≈ 13%)</div>
            </div>
            <div className="m3-card" style={{ padding: 10 }}>
              <strong>High (1.5×)</strong>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Deep work (1h ≈ 19%)</div>
            </div>
            <div className="m3-card" style={{ padding: 10 }}>
              <strong>Draining (2.0×)</strong>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Heavy friction (1h ≈ 25%)</div>
            </div>
          </div>
          <ul style={{ margin: '4px 0', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li>
              <strong>Solid Green Bar</strong> = completed tasks today. <strong>Striped Blue Bar</strong> = open tasks added to today.
            </li>
            <li>
              Tap <strong>Low-Energy Day</strong> on Today to instantly lower today&apos;s capacity cap (e.g. 60%).
            </li>
            <li>
              Tap any <strong>green % pill</strong> on a completed task to adjust how much effort it actually took.
            </li>
            <li>
              Customize active hours, per-weekday capacity, multipliers, or even rename &ldquo;{metric.singular}&rdquo; in <strong>Settings</strong>.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: 'smart-add',
      icon: 'auto_awesome',
      title: 'Smart Quick-Add Shorthand',
      subtitle: 'Type dates, durations, difficulty, @people, and #tags naturally',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
          <p style={{ margin: 0 }}>
            Just type naturally in the <strong>Add a task…</strong> bar. Detected details appear as live chips and are automatically stripped from the final title (tap <strong>×</strong> on any chip to keep that word in the title).
          </p>
          <div className="m3-card" style={{ fontFamily: 'monospace', fontSize: 12.5, padding: 12 }}>
            Clean kitchen tomorrow 2:30pm 1h30m high @Sam #chores
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8, fontSize: 12.5 }}>
            <div><strong>Dates:</strong> <code>today</code>, <code>tomorrow</code>, <code>tmr</code>, <code>mon</code>–<code>sun</code>, <code>next fri</code>, <code>in 3 days</code>, <code>dec 5</code>, <code>12/5</code></div>
            <div><strong>Times:</strong> <code>2pm</code>, <code>9:30am</code>, <code>at 5pm</code>, <code>14:30</code></div>
            <div><strong>Duration:</strong> <code>15m</code>, <code>45min</code>, <code>1h</code>, <code>1.5h</code>, <code>1h30m</code></div>
            <div><strong>Difficulty:</strong> <code>low</code>/<code>easy</code>, <code>med</code>, <code>high</code>/<code>hard</code>, <code>draining</code>/<code>heavy</code>, or explicit <code>25%</code></div>
            <div><strong>People &amp; Tags:</strong> <code>@Name</code> to assign, <code>#tagname</code> to tag</div>
          </div>
        </div>
      ),
    },
    {
      id: 'sharing',
      icon: 'group',
      title: 'Workspaces, Assigning & Declining Tasks',
      subtitle: 'Collaborate with up to 5 Google accounts while keeping Bandwidth personal',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              <strong>Up to 5 Members:</strong> Share your invite code from <strong>Settings → Workspace Members</strong> so others can sign in with Google and join.
            </li>
            <li>
              <strong>Personal {metric.singular}:</strong> Your daily {metric.lower} bar is always private to you.
            </li>
            <li>
              <strong>Opt-in Task Visibility:</strong> Toggle <em>Let workspace members view my non-private tasks</em> in Settings. Even when off, teammates can still assign you tasks and send reminders.
            </li>
            <li>
              <strong>Accept or Decline:</strong> Incoming tasks assigned by someone else appear in the <strong>Incoming Assigned Task</strong> banner. They don&apos;t count toward your {metric.lower} until you tap <strong>Accept</strong> — or tap <strong>Decline</strong> (with an optional note) to return them.
            </li>
            <li>
              <strong>Private Lists &amp; Tasks:</strong> Mark any list, task, or note as <strong>Private</strong> to hide it completely from everyone else.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: 'notes',
      icon: 'sticky_note_2',
      title: 'Notes, Images & Masked Custom Fields',
      subtitle: 'Reference notes, checklists, photos, and tap-to-call phone numbers',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              <strong>Checklists:</strong> Add interactive &ldquo;lists of stuff&rdquo; (packing lists, Costco runs, gift ideas) and check them off right from the card.
            </li>
            <li>
              <strong>Masked Phone Numbers &amp; Codes:</strong> Add a <strong>Phone Number</strong> custom field to auto-format and mask it (e.g. <code>(•••) •••-8910</code>). Tap the eye icon to reveal, or tap <strong>Call</strong> to open your phone dialer directly.
            </li>
            <li>
              <strong>Images &amp; Attachments:</strong> Attach compressed photos to any note with full-screen lightbox preview.
            </li>
            <li>
              <strong>Convert to Task:</strong> Open any note and tap <strong>To Task</strong> to turn it (along with its checklist) into a scheduled task.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: 'recurrence',
      icon: 'repeat',
      title: 'Recurring Tasks & TickTick Import',
      subtitle: 'Flexible repeat rules and 1-click migration from TickTick',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              <strong>Fixed Schedule:</strong> Repeats on exact calendar intervals or specific weekdays (e.g. <em>Every Mon, Wed, Fri</em> or <em>Every 2 weeks</em>).
            </li>
            <li>
              <strong>After Completion:</strong> Schedules the next occurrence based on when you actually finish it (e.g. <em>10 days after completion</em> for chores).
            </li>
            <li>
              <strong>Import from TickTick:</strong> In TickTick go to <em>Settings → Backup &amp; Restore → Generate Backup</em> to download your CSV, then load it under <strong>Settings → Import from TickTick</strong>. Lists, tasks, subtasks, tags, repeat rules, and TickTick notes are imported automatically.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: 'platforms',
      icon: 'devices',
      title: 'Windows Widget, Android App & Google Sync',
      subtitle: 'Install on Android, Windows, and connect Google Calendar & Gmail',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              <strong>Install PWA:</strong> In Chrome/Edge on Windows or Chrome on Android, use <strong>Install app</strong> to run standalone with offline caching and Android Share Target support.
            </li>
            <li>
              <strong>Windows Floating Widget:</strong> Run the included desktop widget (`desktop/`) for a transparent floating Today panel on your Windows desktop with adjustable opacity and a <code>Ctrl+Shift+Space</code> quick-add shortcut.
            </li>
            <li>
              <strong>Keyboard Shortcut:</strong> Press <code>Ctrl + K</code> (or <code>Cmd + K</code>) anywhere in the app for instant Global Search across tasks, notes, and lists.
            </li>
          </ul>
        </div>
      ),
    },
  ];

  return (
    <div className="content-container">
      <section className="m3-card elevated" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 16,
            background: 'var(--md-primary-container)',
            color: 'var(--md-on-primary-container)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Icon name="menu_book" size={26} filled />
        </div>
        <div>
          <h2 style={{ fontSize: 20 }}>Welcome to {metric.singular} — User Guide</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
            Quick tips, shortcuts, and everything you can customize under the hood.
          </p>
        </div>
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {sections.map((sec) => {
          const isOpen = openId === sec.id;
          return (
            <section key={sec.id} className="m3-card elevated" style={{ padding: 0, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? '' : sec.id)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '16px 18px',
                  border: 'none',
                  background: 'transparent',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Icon name={sec.icon} size={22} style={{ color: 'var(--md-primary)' }} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{sec.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                      {sec.subtitle}
                    </div>
                  </div>
                </div>
                <Icon name={isOpen ? 'expand_less' : 'expand_more'} size={22} />
              </button>

              {isOpen && (
                <div
                  style={{
                    padding: '0 18px 18px',
                    borderTop: '1px solid var(--md-outline-variant)',
                    paddingTop: 14,
                  }}
                >
                  {sec.content}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
