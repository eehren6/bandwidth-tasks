import { test, expect, type Page } from '@playwright/test';

async function dismissMorningBriefingIfOpen(page: Page) {
  // Morning Briefing opens automatically in Preview Mode after 09:00 local time
  const briefingHeading = page.getByRole('heading', { name: /Good morning/i });
  try {
    await briefingHeading.waitFor({ state: 'visible', timeout: 2_500 });
    const closeBtn = page.getByRole('dialog').getByRole('button', { name: /Close|Got it|Start/i }).first();
    await closeBtn.click();
    await expect(briefingHeading).toBeHidden();
  } catch {
    // Briefing did not auto-open (e.g. before 09:00 local time)
  }
}

async function openNavView(page: Page, label: 'Today' | 'Notes' | 'Settings') {
  if (label === 'Settings') {
    await page.getByRole('button', { name: 'Settings and customization' }).click();
    await expect(page.getByRole('button', { name: /Settings sections menu/i })).toBeVisible();
    return;
  }
  const navBtn = page
    .locator('.nav-item:visible, .mobile-nav-btn:visible')
    .filter({ hasText: label })
    .first();
  await navBtn.click();
}

test.describe('Bandwidth core user journeys (Preview Mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.quick-add-input')).toBeVisible({ timeout: 15_000 });
    await dismissMorningBriefingIfOpen(page);
  });

  test('Quick Add parses natural language, creates task, and completes it', async ({ page }) => {
    const input = page.locator('.quick-add-input');
    await input.fill('Prepare launch checklist 1h high p1');

    // Verify smart-parsed preview chips appear
    await expect(page.getByText('Detected:')).toBeVisible();

    await page.getByRole('button', { name: 'Add', exact: true }).click();

    // New task should appear in Today's open list
    const taskCard = page.locator('.task-card:not(.done)', {
      hasText: 'Prepare launch checklist',
    });
    await expect(taskCard).toBeVisible();

    // Complete the task via its checkbox
    await taskCard.getByRole('checkbox').click();

    // Task leaves the open list and shows up under Completed Today
    await expect(taskCard).toHaveCount(0);
    await expect(page.getByText(/Completed Today/i)).toBeVisible();
  });

  test('Task Editor updates task title and shows creation metadata', async ({ page }) => {
    // Open the first open Today task
    const firstCard = page.locator('.task-card:not(.done)').first();
    await expect(firstCard).toBeVisible();
    await firstCard.locator('.task-body').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Created /i)).toBeVisible();

    const titleInput = dialog.locator('input[type="text"]').first();
    await titleInput.fill('Edited E2E Task Title');
    await dialog.getByRole('button', { name: /Save Changes/i }).click();

    await expect(dialog).toBeHidden();
    await expect(page.locator('.task-card .task-title', { hasText: 'Edited E2E Task Title' })).toBeVisible();
  });

  test('Today manual drag-and-drop sorting reorders tasks', async ({ page }) => {
    // Enable Manual Sorting in Settings -> Appearance & Layout
    await openNavView(page, 'Settings');
    await page.getByRole('button', { name: /Settings sections menu/i }).click();
    await page.getByRole('tab', { name: /Appearance/i }).click();

    const manualSwitch = page.getByRole('switch', {
      name: /Allow Manual Sorting of Today/i,
    });
    await expect(manualSwitch).toBeVisible();
    if ((await manualSwitch.getAttribute('aria-checked')) !== 'true') {
      await manualSwitch.click();
    }
    await expect(manualSwitch).toHaveAttribute('aria-checked', 'true');

    // Return to Today and verify Manual Sort chip is selectable right on Today
    await openNavView(page, 'Today');
    const manualSortBtn = page.getByRole('button', { name: /Manual Sort/i });
    await expect(manualSortBtn).toBeVisible();
    await expect(manualSortBtn).toHaveAttribute('aria-pressed', 'true');
    const rows = page.locator('[data-today-task-id]');
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const firstIdBefore = await rows.nth(0).getAttribute('data-today-task-id');
    const secondIdBefore = await rows.nth(1).getAttribute('data-today-task-id');
    expect(firstIdBefore).toBeTruthy();
    expect(secondIdBefore).toBeTruthy();
    expect(firstIdBefore).not.toBe(secondIdBefore);

    const firstHandle = rows.nth(0).locator('.task-drag-handle');
    const secondBox = await rows.nth(1).boundingBox();
    const handleBox = await firstHandle.boundingBox();
    expect(handleBox).not.toBeNull();
    expect(secondBox).not.toBeNull();

    // Perform unified Pointer Events drag onto the second task
    const startX = handleBox!.x + handleBox!.width / 2;
    const startY = handleBox!.y + handleBox!.height / 2;
    const endY = secondBox!.y + secondBox!.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, (startY + endY) / 2, { steps: 6 });
    await page.mouse.move(startX, endY, { steps: 6 });
    await page.mouse.up();

    // First and second tasks should have swapped order
    await expect(rows.nth(0)).toHaveAttribute('data-today-task-id', secondIdBefore!);
    await expect(rows.nth(1)).toHaveAttribute('data-today-task-id', firstIdBefore!);
  });

  test('Notes editor supports custom fields and checklist items', async ({ page }) => {
    await openNavView(page, 'Notes');
    await page.getByRole('button', { name: /New Note/i }).click();

    const dialog = page.getByRole('dialog', { name: 'New Note' });
    await expect(dialog).toBeVisible();

    await dialog.getByPlaceholder('Note title…').fill('E2E Household Reference');

    // Add checklist items
    const checklistInput = dialog.getByPlaceholder('Add item or paste a list…');
    await checklistInput.fill('Check smoke alarms');
    await checklistInput.press('Enter');
    await checklistInput.fill('Replace HVAC filter');
    await checklistInput.press('Enter');

    // Add a custom Phone field
    await dialog.getByPlaceholder('Label (e.g. Plumber, Gate Code)').fill('Emergency Plumber');
    await dialog.locator('input[type="tel"]').fill('5551234567');
    await dialog.getByRole('button', { name: 'Add Field' }).click();

    await dialog.getByRole('button', { name: /Create Note/i }).click();
    await expect(dialog).toBeHidden();

    // Verify rendered note card shows title, custom field, and checklist item
    await expect(page.getByText('E2E Household Reference')).toBeVisible();
    await expect(page.getByText('Emergency Plumber')).toBeVisible();
    await expect(page.getByText('Check smoke alarms')).toBeVisible();
  });

  test('Workspace CSV export downloads a populated CSV file', async ({ page }) => {
    await openNavView(page, 'Settings');
    await page.getByRole('button', { name: /Settings sections menu/i }).click();
    await page.getByRole('tab', { name: /Import & Data/i }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export CSV/i }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^bandwidth-export-.*\.csv$/);
    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();

    const chunks: Buffer[] = [];
    for await (const chunk of stream!) {
      chunks.push(Buffer.from(chunk));
    }
    const csvText = Buffer.concat(chunks).toString('utf8');
    expect(csvText).toContain('Type,ID,Title,Status');
    expect(csvText).toContain('Task');
    expect(csvText).toContain('Note');
  });
});
