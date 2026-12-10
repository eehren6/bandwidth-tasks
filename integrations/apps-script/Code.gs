/**
 * Bandwidth Tasks — Personal Google Apps Script Bridge
 *
 * Provides (with zero 7-day OAuth expiry and zero CASA audit costs):
 * 1. Gmail Workspace Add-on Sidebar (Gmail Web + Android Gmail app)
 * 2. "To-Task" Gmail Label Auto-Importer (runs every 5 minutes)
 * 3. 2-Way Google Calendar Sync (Dedicated "Bandwidth Tasks" calendar + Primary events -> Bandwidth)
 *
 * Configure Script Properties (Project Settings -> Script Properties):
 *   BRIDGE_URL    = https://<region>-<project-id>.cloudfunctions.net/bridgeApi
 *   BRIDGE_SECRET = <same secret stored in Firebase Secret Manager>
 */

const DEDICATED_CALENDAR_NAME = 'Bandwidth Tasks';
const SOURCE_GMAIL_LABEL = 'To-Task';
const IMPORTED_GMAIL_LABEL = 'To-Task/Imported';

function getBridgeConfig_() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('BRIDGE_URL');
  const secret = props.getProperty('BRIDGE_SECRET');
  if (!url || !secret) {
    throw new Error('Set BRIDGE_URL and BRIDGE_SECRET in Apps Script Project Settings -> Script Properties.');
  }
  return { url, secret, email: Session.getActiveUser().getEmail() };
}

function callBridge_(action, payload) {
  const cfg = getBridgeConfig_();
  const response = UrlFetchApp.fetch(cfg.url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-bridge-secret': cfg.secret },
    payload: JSON.stringify({ action, userEmail: cfg.email, payload }),
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  const data = JSON.parse(response.getContentText() || '{}');
  if (code >= 400) {
    throw new Error(data.error || 'Bridge request failed with status ' + code);
  }
  return data;
}

/* ==========================================================================
   1. GMAIL ADD-ON SIDEBAR (Works in Gmail Web & Android Gmail App)
   ========================================================================== */

function onGmailMessageOpen(e) {
  const accessToken = e.gmail.accessToken;
  GmailApp.setCurrentMessageAccessToken(accessToken);
  const messageId = e.gmail.messageId;
  const message = GmailApp.getMessageById(messageId);
  const thread = message.getThread();
  const subject = message.getSubject() || 'Email Follow-up';
  const snippet = message.getPlainBody().slice(0, 220).replace(/\s+/g, ' ').trim();
  const permalink = thread.getPermalink();
  const todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

  const card = CardService.newCardBuilder()
    .setHeader(
      CardService.newCardHeader()
        .setTitle('Add to Bandwidth')
        .setSubtitle('Create a household task from this email')
    );

  const section = CardService.newCardSection()
    .addWidget(
      CardService.newTextInput()
        .setFieldName('title')
        .setTitle('Task Title')
        .setValue(subject)
    )
    .addWidget(
      CardService.newTextInput()
        .setFieldName('scheduledDate')
        .setTitle('Scheduled Date (YYYY-MM-DD)')
        .setValue(todayStr)
    )
    .addWidget(
      CardService.newSelectionInput()
        .setType(CardService.SelectionInputType.DROPDOWN)
        .setTitle('Estimated Duration')
        .setFieldName('durationMinutes')
        .addItem('Leave blank (default 10%)', '', true)
        .addItem('15 minutes', '15', false)
        .addItem('30 minutes', '30', false)
        .addItem('1 hour', '60', false)
        .addItem('2 hours', '120', false)
    )
    .addWidget(
      CardService.newSelectionInput()
        .setType(CardService.SelectionInputType.DROPDOWN)
        .setTitle('Complexity')
        .setFieldName('complexity')
        .addItem('Leave blank (default 10%)', '', true)
        .addItem('Low (0.75x)', 'low', false)
        .addItem('Medium (1.0x)', 'medium', false)
        .addItem('High (1.5x)', 'high', false)
        .addItem('Draining (2.0x)', 'draining', false)
    )
    .addWidget(
      CardService.newTextInput()
        .setFieldName('bandwidthOverridePct')
        .setTitle('Manual Bandwidth % Override (optional)')
        .setHint('Leave blank to auto-calculate')
    )
    .addWidget(
      CardService.newTextButton()
        .setText('Create Bandwidth Task')
        .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
        .setOnClickAction(
          CardService.newAction()
            .setFunctionName('onCreateTaskFromGmail')
            .setParameters({
              threadId: thread.getId(),
              messageId: messageId,
              subject: subject,
              snippet: snippet,
              permalink: permalink,
            })
        )
    );

  return card.addSection(section).build();
}

function onCreateTaskFromGmail(e) {
  const form = e.formInput || {};
  const params = e.parameters || {};

  callBridge_('gmail_create_task', {
    title: form.title || params.subject,
    notes: params.snippet ? 'From Gmail: ' + params.snippet : '',
    scheduledDate: form.scheduledDate || null,
    durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : null,
    complexity: form.complexity || null,
    bandwidthOverridePct: form.bandwidthOverridePct ? Number(form.bandwidthOverridePct) : null,
    gmailSource: {
      threadId: params.threadId,
      messageId: params.messageId,
      subject: params.subject,
      snippet: params.snippet,
      permalink: params.permalink,
    },
  });

  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText('Added to Bandwidth!'))
    .build();
}

/* ==========================================================================
   2. GMAIL "To-Task" LABEL AUTO-IMPORTER (Attach a 5-min time trigger)
   ========================================================================== */

function importLabeledEmails() {
  const sourceLabel = GmailApp.getUserLabelByName(SOURCE_GMAIL_LABEL) || GmailApp.createLabel(SOURCE_GMAIL_LABEL);
  const doneLabel = GmailApp.getUserLabelByName(IMPORTED_GMAIL_LABEL) || GmailApp.createLabel(IMPORTED_GMAIL_LABEL);

  const threads = sourceLabel.getThreads(0, 25);
  const todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

  threads.forEach(function (thread) {
    const firstMsg = thread.getMessages()[0];
    const subject = thread.getFirstMessageSubject() || 'Email Task';
    const snippet = firstMsg ? firstMsg.getPlainBody().slice(0, 200).replace(/\s+/g, ' ').trim() : '';

    callBridge_('gmail_create_task', {
      title: subject,
      notes: snippet,
      scheduledDate: todayStr,
      gmailSource: {
        threadId: thread.getId(),
        subject: subject,
        snippet: snippet,
        permalink: thread.getPermalink(),
      },
    });

    thread.removeLabel(sourceLabel);
    thread.addLabel(doneLabel);
  });
}

/* ==========================================================================
   3. 2-WAY GOOGLE CALENDAR SYNC (Attach a 5-min trigger + Calendar Updated trigger)
   ========================================================================== */

function getOrCreateDedicatedCalendar_() {
  const cals = CalendarApp.getCalendarsByName(DEDICATED_CALENDAR_NAME);
  if (cals.length > 0) return cals[0];
  return CalendarApp.createCalendar(DEDICATED_CALENDAR_NAME, {
    summary: 'Tasks synced 2-way with Bandwidth Tasks app',
    color: '#1a73e8',
  });
}

function syncGoogleCalendar() {
  const tz = Session.getScriptTimeZone();
  const taskCal = getOrCreateDedicatedCalendar_();
  const primaryCal = CalendarApp.getDefaultCalendar();

  const startWindow = new Date();
  startWindow.setHours(0, 0, 0, 0);
  // End-of-day on day +14 so CalendarApp.getEvents matches the server's inclusive windowEndDate (H10)
  const endWindow = new Date(startWindow.getTime() + 15 * 24 * 60 * 60 * 1000 - 1);
  const windowStartDate = Utilities.formatDate(startWindow, tz, 'yyyy-MM-dd');
  const windowEndDate = Utilities.formatDate(endWindow, tz, 'yyyy-MM-dd');

  // A) Collect external primary calendar events to inform daily Bandwidth
  const primaryEvents = primaryCal.getEvents(startWindow, endWindow);
  const externalEvents = primaryEvents
    .filter(function (ev) {
      return !ev.isAllDayEvent();
    })
    .map(function (ev) {
      const s = ev.getStartTime();
      const e = ev.getEndTime();
      const durMins = Math.max(15, Math.round((e.getTime() - s.getTime()) / 60000));
      return {
        id: ev.getId(),
        date: Utilities.formatDate(s, tz, 'yyyy-MM-dd'),
        startTime: Utilities.formatDate(s, tz, 'HH:mm'),
        endTime: Utilities.formatDate(e, tz, 'HH:mm'),
        durationMinutes: durMins,
        title: ev.getTitle() || 'Calendar Event',
        calendarName: primaryCal.getName() || 'Google Calendar',
      };
    });

  // B) Collect any user drag/resize changes made directly in the "Bandwidth Tasks" Google Calendar
  const managedEvents = taskCal.getEvents(startWindow, endWindow);
  const taskUpdatesFromCalendar = [];
  const managedByTaskId = {};

  managedEvents.forEach(function (ev) {
    const taskId = ev.getTag('bandwidthTaskId');
    if (!taskId) return;
    managedByTaskId[taskId] = ev;

    const s = ev.getStartTime();
    const e = ev.getEndTime();
    const durMins = ev.isAllDayEvent() ? 30 : Math.max(15, Math.round((e.getTime() - s.getTime()) / 60000));
    const lastUpdated = ev.getLastUpdated();
    taskUpdatesFromCalendar.push({
      taskId: taskId,
      googleCalendarEventId: ev.getId(),
      scheduledDate: Utilities.formatDate(s, tz, 'yyyy-MM-dd'),
      scheduledTime: ev.isAllDayEvent() ? null : Utilities.formatDate(s, tz, 'HH:mm'),
      durationMinutes: durMins,
      lastUpdatedAt: lastUpdated ? lastUpdated.toISOString() : null,
    });
  });

  // C) Exchange state with Firebase bridge (using matching date window on both sides)
  const result = callBridge_('calendar_sync', {
    windowStartDate: windowStartDate,
    windowEndDate: windowEndDate,
    externalEvents: externalEvents,
    taskUpdatesFromCalendar: taskUpdatesFromCalendar,
  });

  // D) Push App tasks -> Dedicated Google Calendar
  const tasksForCalendar = result.tasksForCalendar || [];
  tasksForCalendar.forEach(function (task) {
    if (!task.scheduledDate) return;
    const existingEv = managedByTaskId[task.id];
    const parts = task.scheduledDate.split('-').map(Number);

    if (task.scheduledTime) {
      const tParts = task.scheduledTime.split(':').map(Number);
      const start = new Date(parts[0], parts[1] - 1, parts[2], tParts[0], tParts[1]);
      const dur = task.durationMinutes || 30;
      const end = new Date(start.getTime() + dur * 60000);

      if (existingEv) {
        if (existingEv.getTitle() !== task.title) existingEv.setTitle(task.title);
        if (existingEv.getStartTime().getTime() !== start.getTime() || existingEv.getEndTime().getTime() !== end.getTime()) {
          existingEv.setTime(start, end);
        }
      } else {
        const created = taskCal.createEvent(task.title, start, end, { description: task.notes || '' });
        created.setTag('bandwidthTaskId', task.id);
      }
    } else if (!existingEv) {
      const allDay = new Date(parts[0], parts[1] - 1, parts[2]);
      const created = taskCal.createAllDayEvent(task.title, allDay, { description: task.notes || '' });
      created.setTag('bandwidthTaskId', task.id);
    }
  });
}

/**
 * Helper: Run once from the Apps Script editor to register the 5-minute background triggers.
 */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importLabeledEmails').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('syncGoogleCalendar').timeBased().everyMinutes(5).create();
}
