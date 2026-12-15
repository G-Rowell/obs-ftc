// The ATEM switcher end to end: the dashboard tells the ATEM helper (build/atem-helper.cjs, run with
// Node as volunteers run it) through the mock OBS which input a pretend ATEM (src/test/fakeAtem.ts)
// puts on program, by hand and as FTC Live (a mock) moves matches between fields.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Page } from '@playwright/test';
import { FakeAtem, startFakeAtem } from '../src/test/fakeAtem';
import { MockFtcLive, startMockFtcLive } from './support/mockFtcLive';
import { MockObs } from './support/mockObs';
import { expect, test as base } from './support/fixtures';

const HELPER = fileURLToPath(new URL('../build/atem-helper.cjs', import.meta.url));

interface Helper {
  output: () => string;
  stop: () => Promise<void>;
}

const test = base.extend<{ atem: FakeAtem; ftcLive: MockFtcLive; startHelper: () => Helper }>({
  // Input 3 is on program at the start, so no field is.
  atem: async ({}, use) => {
    const atem = await startFakeAtem({ program: 3, preview: 4 });
    await use(atem);
    await atem.close();
  },
  ftcLive: async ({}, use) => {
    const ftcLive = await startMockFtcLive({ fieldCount: 2 });
    await use(ftcLive);
    await ftcLive.close();
  },
  // Starts the helper against the test's mock OBS; every helper started is stopped afterwards, and its
  // output attached to the report.
  startHelper: async ({ obs }, use, testInfo) => {
    const helpers: Helper[] = [];
    await use(() => {
      const child = spawn(process.execPath, [HELPER, '--obs', `127.0.0.1:${obs.port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { output += chunk; });
      const helper = {
        output: () => output,
        stop: () => new Promise<void>(resolve => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve();
          child.once('exit', () => resolve());
          child.kill('SIGTERM');
        }),
      };
      helpers.push(helper);
      return helper;
    });
    for (const [index, helper] of helpers.entries()) {
      await helper.stop();
      await testInfo.attach(`atem-helper-${index + 1}.log`, { body: helper.output(), contentType: 'text/plain' });
    }
  },
});

const section = (page: Page, heading: string) =>
  page.locator('.section', { has: page.getByRole('heading', { name: heading, exact: true }) });

const connectObs = async (page: Page, obs: MockObs) => {
  const panel = section(page, 'OBS Studio Connection');
  await panel.getByPlaceholder('Enter OBS Studio IP').fill('127.0.0.1');
  await panel.getByPlaceholder('Port').fill(String(obs.port));
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByText('Connected', { exact: true })).toBeVisible();
};

const connectFtcLive = async (page: Page, ftcLive: MockFtcLive) => {
  const panel = section(page, 'FTC Live Server');
  await panel.getByPlaceholder('Enter server IP').fill(ftcLive.host);
  await panel.getByRole('button', { name: 'Get Event Codes' }).click();
  await panel.getByRole('combobox').selectOption(ftcLive.event.eventCode);
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByText('Connected', { exact: true })).toBeVisible();
  await ftcLive.connected();
};

const connectAtem = async (page: Page, atem: FakeAtem) => {
  const panel = section(page, 'ATEM Switcher');
  await panel.getByLabel('ATEM address').fill(atem.address);
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByText(`ATEM Mini Pro at ${atem.address}`)).toBeVisible();
  return panel;
};

test('switches the ATEM by hand and as matches move between fields', async ({ page, obs, atem, ftcLive, startHelper }) => {
  await page.goto('/');
  await connectFtcLive(page, ftcLive);
  await connectObs(page, obs);
  const panel = section(page, 'ATEM Switcher');

  await test.step('until the helper runs, the dashboard says how to start it, and offers it for download', async () => {
    await expect(panel.getByRole('note')).toContainText('The ATEM helper is not running.');
    await expect(panel.getByRole('note')).toContainText('node atem-helper.cjs');
    const href = await panel.getByRole('link', { name: 'atem-helper.cjs' }).getAttribute('href');
    const response = await page.request.get(href ?? '');
    expect(response.ok()).toBe(true);
    expect(await response.text()).toMatch(/^#!\/usr\/bin\/env node/);
  });

  const helper = startHelper();
  await test.step('the helper shows up', async () => {
    await expect(panel.getByText(/^ATEM helper running on /)).toBeVisible();
    await expect(panel.getByRole('note')).toHaveCount(0);
  });

  await test.step('connects to the ATEM and puts each field on its usual input', async () => {
    await connectAtem(page, atem);
    await expect(panel.getByLabel('Field 1', { exact: true })).toHaveValue('1');
    await expect(panel.getByLabel('Field 2', { exact: true })).toHaveValue('2');
    await expect(panel.getByLabel('Finals', { exact: true })).toHaveValue('1');
    await expect(panel.getByLabel('Field 2', { exact: true }).getByRole('option')).toHaveText([
      'Don\'t switch', '0: Black', '1: Camera 1', '2: Camera 2', '3: Camera 3', '4: Camera 4',
      '1000: Color Bars', '2001: Color 1', '3010: Media Player 1',
    ]);
    await expect(panel.getByText('On air')).toHaveCount(0);
    expect(helper.output()).toContain(`Connected to ATEM Mini Pro at ${atem.address}.`);
  });

  await test.step('shows a field now', async () => {
    await panel.getByRole('button', { name: 'Show Field 2 now' }).click();
    await expect.poll(atem.program).toBe(2);
    await expect(panel.getByRole('row', { name: /Field 2/ })).toContainText('On air');
  });

  await test.step('follows matches between fields with cuts', async () => {
    ftcLive.send('SHOW_PREVIEW', { number: 1, field: 1 });
    await expect.poll(atem.program).toBe(1);
    ftcLive.send('MATCH_START', { number: 2, field: 2 });
    await expect.poll(atem.program).toBe(2);
    ftcLive.send('MATCH_START', { number: 3, field: 0 });
    await expect.poll(atem.program).toBe(1);
    expect(new Set(atem.received)).toEqual(new Set(['CPgI']));
  });

  await test.step('uses the picked input, with the ATEM\'s own transition', async () => {
    await panel.getByLabel('Field 2', { exact: true }).selectOption('4');
    await panel.getByLabel('The ATEM\'s transition (Auto)').check();
    atem.received.length = 0;
    ftcLive.send('SHOW_PREVIEW', { number: 4, field: 2 });
    await expect.poll(atem.program).toBe(4);
    expect(atem.received).toEqual(['CPvI', 'DAut']);
  });

  await test.step('leaves the ATEM alone for a field set not to switch, and for other events', async () => {
    await panel.getByLabel('Field 1', { exact: true }).selectOption({ label: 'Don\'t switch' });
    atem.received.length = 0;
    ftcLive.send('SHOW_PREVIEW', { number: 5, field: 1 });
    // Match Commit is not a transition trigger by default.
    ftcLive.send('MATCH_COMMIT', { number: 6, field: 0 });
    await page.waitForTimeout(1500);
    expect(atem.received).toEqual([]);
  });

  await test.step('disconnecting lets go of the ATEM', async () => {
    await panel.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel.getByText('Not in use')).toBeVisible();
    await expect.poll(() => helper.output()).toContain('Not using an ATEM.');
  });
});

test('a restarted helper and a reloaded dashboard carry on with the same ATEM', async ({ page, obs, atem, startHelper }) => {
  await page.goto('/');
  await connectObs(page, obs);
  const first = startHelper();
  await connectAtem(page, atem);

  await test.step('a new helper is told which ATEM to use', async () => {
    await first.stop();
    const second = startHelper();
    await expect.poll(() => second.output()).toContain(`Connected to ATEM Mini Pro at ${atem.address}.`);
    expect(atem.clients()).toBe(2);
  });

  await test.step('the dashboard remembers the ATEM and its inputs', async () => {
    await page.reload();
    await connectObs(page, obs);
    const panel = section(page, 'ATEM Switcher');
    await expect(panel.getByText(`ATEM Mini Pro at ${atem.address}`)).toBeVisible();
    await expect(panel.getByLabel('ATEM address')).toHaveValue(atem.address);
    await panel.getByRole('button', { name: 'Show Field 1 now' }).click();
    await expect.poll(atem.program).toBe(1);
  });
});

test('says when the helper cannot reach the ATEM', async ({ page, obs, startHelper }) => {
  // A port with nothing behind it.
  const gone = await startFakeAtem();
  await gone.close();
  await page.goto('/');
  await connectObs(page, obs);
  startHelper();
  const panel = section(page, 'ATEM Switcher');
  await expect(panel.getByText(/^ATEM helper running on /)).toBeVisible();
  await panel.getByLabel('ATEM address').fill(gone.address);
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByText('Connecting', { exact: true })).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText(`No answer from the ATEM at ${gone.address}.`, { timeout: 15_000 });
  await expect(panel.getByRole('button', { name: 'Show Field 1 now' })).toBeDisabled();
});
