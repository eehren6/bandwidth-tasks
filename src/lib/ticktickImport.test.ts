import { describe, it, expect } from 'vitest';
import { parseTasksCsv, parseTickTickCsv, parseTickTickRecurrence } from './ticktickImport';

const SAMPLE_TICKTICK_CSV = `"Date: 2026-11-27+0000"
"Version: 7.1"
"Status: 
0 Normal
1 Completed
2 Archived"
"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"
"","Home","Clean garage","TEXT","chores, weekend","Sweep floor and organize shelves","N","","2026-11-29T10:30:00+0000","","RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SA","5","0","2026-11-20T09:00:00+0000","","1","America/New_York","false","false","","","list","tt-100",""
"","Home","Buy storage bins","TEXT","","","N","","2026-11-29T10:30:00+0000","","","1","0","2026-11-20T09:01:00+0000","","2","America/New_York","false","false","","","list","tt-101","tt-100"
"","Errands","Old finished task","TEXT","quick","","N","","2026-11-10T00:00:00+0000","","","0","1","2026-11-01T09:00:00+0000","2026-11-10T12:00:00+0000","3","America/New_York","true","false","","","list","tt-102",""
"","Ideas","Packing List","NOTE","travel","▫ Passport
▪ Chargers","Y","","","","","0","0","2026-11-21T09:00:00+0000","","4","America/New_York","true","false","","","list","tt-103",""
`;

describe('TickTick CSV Importer', () => {
  it('parses TickTick metadata preamble, tasks, subtasks, tags, recurrence, and notes', () => {
    const result = parseTickTickCsv(SAMPLE_TICKTICK_CSV, {
      includeCompleted: false,
      mapPriorityToComplexity: true,
    });

    expect(result.warnings).toHaveLength(0);
    expect(result.skippedCompletedCount).toBe(1);
    expect(result.listNames).toEqual(['Home']);
    expect(result.tagNames).toEqual(['chores', 'weekend', 'travel']);

    // Parent task absorbed child subtask tt-101
    expect(result.tasks).toHaveLength(1);
    const task = result.tasks[0];
    expect(task.title).toBe('Clean garage');
    expect(task.scheduledDate).toBe('2026-11-29');
    // 2026-11-29T10:30:00+0000 converted to America/New_York (EST = UTC-5) is 05:30
    expect(task.scheduledTime).toBe('05:30');
    expect(task.complexity).toBe('high');
    expect(task.recurrence).toEqual({
      mode: 'fixed',
      interval: 2,
      unit: 'weeks',
      weekdays: [6],
      endDate: null,
    });
    expect(task.subtasks).toHaveLength(1);
    expect(task.subtasks[0].title).toBe('Buy storage bins');

    // Note with checklist imported cleanly into Notes!
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0].title).toBe('Packing List');
    expect(result.notes[0].checklist).toHaveLength(2);
    expect(result.notes[0].checklist[0]).toMatchObject({ text: 'Passport', done: false });
    expect(result.notes[0].checklist[1]).toMatchObject({ text: 'Chargers', done: true });
  });

  it('includes completed tasks when includeCompleted is true', () => {
    const result = parseTickTickCsv(SAMPLE_TICKTICK_CSV, {
      includeCompleted: true,
      mapPriorityToComplexity: false,
    });
    expect(result.skippedCompletedCount).toBe(0);
    expect(result.tasks).toHaveLength(2);
    expect(result.tasks[0].complexity).toBeNull();
  });

  it('parses daily/monthly RRULE strings', () => {
    expect(parseTickTickRecurrence('RRULE:FREQ=DAILY;INTERVAL=3')).toEqual({
      mode: 'fixed',
      interval: 3,
      unit: 'days',
      weekdays: undefined,
      endDate: null,
    });
  });

  it('converts UTC offsets to row Timezone and preserves midnight timed tasks', () => {
    const csv = `"List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","taskId","parentId"
"Work","Tokyo All-Day","TEXT","","","N","","2026-11-28T15:00:00+0000","","","0","0","","","","Asia/Tokyo","true","tt-tokyo",""
"Work","Midnight Deploy","TEXT","","","N","","2026-11-29T00:00:00+0000","","","0","0","","","","UTC","false","tt-mid",""
`;
    const result = parseTickTickCsv(csv);
    expect(result.tasks).toHaveLength(2);
    // 2026-11-28T15:00:00Z in Asia/Tokyo (UTC+9) is 2026-11-29
    expect(result.tasks[0].scheduledDate).toBe('2026-11-29');
    expect(result.tasks[0].scheduledTime).toBeNull();
    // 00:00 UTC timed task must keep '00:00' instead of dropping its time
    expect(result.tasks[1].scheduledDate).toBe('2026-11-29');
    expect(result.tasks[1].scheduledTime).toBe('00:00');
  });

  it('parses Todoist CSV exports with sections, indented subtasks, and priority', () => {
    const todoistCsv = `TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE
section,Errands,,,,,,,en,
task,Buy groceries,Check pantry first,1,1,Me,,2026-12-20,en,
task,Pick up milk,,4,2,Me,,,en,
meta,view_style=list,,,,,,,,
`;
    const result = parseTasksCsv(todoistCsv);
    expect(result.detectedSource).toBe('Todoist');
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0].listName).toBe('Errands');
    expect(result.tasks[0].title).toBe('Buy groceries');
    expect(result.tasks[0].notes).toBe('Check pantry first');
    expect(result.tasks[0].priority).toBe('high');
    expect(result.tasks[0].complexity).toBe('high');
    expect(result.tasks[0].scheduledDate).toBe('2026-12-20');
    expect(result.tasks[0].subtasks).toHaveLength(1);
    expect(result.tasks[0].subtasks[0].title).toBe('Pick up milk');
  });

  it('parses generic CSV exports (Asana/Trello/To Do) with US dates, duration, and rejects invalid dates', () => {
    const genericCsv = `Task Name,Project,Due Date,Duration,Priority,Tags,Completed,Notes
Draft Q1 roadmap,Product,12/22/2026,45m,high,"strategy, planning",false,Include mobile milestones
Done item,Product,12/20/2026,15,low,,true,Already finished
Bad date task,Product,2026-02-30,1h,medium,,false,Should drop rolled-over invalid date
`;
    const result = parseTasksCsv(genericCsv, {
      includeCompleted: false,
      mapPriorityToComplexity: true,
    });
    expect(result.tasks).toHaveLength(2);
    expect(result.skippedCompletedCount).toBe(1);
    expect(result.tasks[0].title).toBe('Draft Q1 roadmap');
    expect(result.tasks[0].listName).toBe('Product');
    expect(result.tasks[0].scheduledDate).toBe('2026-12-22');
    expect(result.tasks[0].durationMinutes).toBe(45);
    expect(result.tasks[0].priority).toBe('high');
    expect(result.tasks[0].tags).toEqual(['strategy', 'planning']);
    // Invalid Feb 30 date must not roll over to March
    expect(result.tasks[1].scheduledDate).toBeNull();
    expect(result.tasks[1].durationMinutes).toBe(60);
  });
});
