import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';

const ALL_DAY = Array.from({ length: 7 }, (_, weekday) => ({ weekday, open_time: '00:00', close_time: '23:59', break_start: null, break_end: null }));

async function workspace(request: APIRequestContext, name: string) {
  const email = `owner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@e2e.test`;
  const r = await request.post('/api/auth/setup', { data: { business: { name, timezone: 'Asia/Kolkata' }, owner: { name: 'Owner', email, password: 'password123' } } });
  expect(r.ok()).toBeTruthy();
  const { slug } = await r.json();
  await request.put('/api/admin/hours', { data: ALL_DAY });
  const cfg = await (await request.get('/api/admin/config')).json();
  return { slug, email, serviceId: cfg.services[0].id, counterId: cfg.counters[0].id };
}

async function staffPage(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  return { ctx, page };
}

test('patient joins by QR page, staff calls them, phone and TV update live, offline phone recovers', async ({ browser, request }) => {
  const ws = await workspace(request, `E2E Clinic ${Date.now()}`);

  // Patient on a phone
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const phone = await phoneCtx.newPage();
  await phone.goto(`/b/${ws.slug}`);
  await phone.getByRole('button', { name: 'Join queue' }).click();
  await phone.getByLabel('Your name').fill('Meera');
  await phone.getByLabel('Mobile number').fill('9000000003');
  await phone.getByRole('button', { name: 'Get my token' }).click();
  await expect(phone).toHaveURL(/\/t\//);
  await expect(phone.getByText('A-001')).toBeVisible();
  await expect(phone.getByText('Waiting', { exact: true })).toBeVisible();

  // Waiting-room TV
  const tvCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const tv = await tvCtx.newPage();
  await tv.goto(`/display/${ws.slug}`);
  await expect(tv.getByText('A-001')).toBeVisible(); // in "Up next"
  await expect(tv.getByText('Please wait to be called')).toBeVisible();

  // Doctor at the counter (a separate browser)
  const { page: doc } = await staffPage(browser, ws.email);
  await doc.goto('/app/counter');
  await doc.getByRole('button', { name: /Room 1/ }).click();
  await doc.getByRole('button', { name: 'Open counter' }).click();
  await doc.getByRole('button', { name: /Call next · A-001/ }).click();

  // Phone flips to "your turn" without a reload; TV shows the counter
  await expect(phone.getByText("It's your turn")).toBeVisible({ timeout: 5000 });
  await expect(phone.getByText('Go to Room 1')).toBeVisible();
  await expect(tv.getByText('Room 1')).toBeVisible({ timeout: 5000 });
  await expect(tv.getByText('Meera')).toHaveCount(0); // names never on the public screen

  // Phone loses Wi-Fi; staff finishes; phone comes back and shows the true state
  await phoneCtx.setOffline(true);
  await doc.getByRole('button', { name: 'Patient arrived' }).click();
  await doc.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(doc.getByText('No one waiting right now')).toBeVisible();
  await phoneCtx.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(phone.getByText('This token is closed')).toBeVisible({ timeout: 15_000 });
});

test('the same slot cannot be booked twice from two phones', async ({ browser, request }) => {
  const ws = await workspace(request, `E2E Lab ${Date.now()}`);
  const cfg = await (await request.get('/api/admin/config')).json();
  await request.put(`/api/admin/services/${ws.serviceId}`, { data: { ...cfg.services[0], walkins: true, online_join: true, appointments: true, active: true, slot_capacity: 1 } });

  const open = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(`/b/${ws.slug}/book?service=${ws.serviceId}`);
    await p.getByRole('button', { name: 'Today', exact: true }).locator('xpath=following-sibling::button[1]').click(); // tomorrow
    return p;
  };
  const [a, b] = await Promise.all([open(), open()]);
  for (const p of [a, b]) {
    await p.getByRole('button', { name: '10:00', exact: true }).click();
    await p.getByLabel('Name').fill(p === a ? 'Asha' : 'Bala');
    await p.getByLabel('Mobile number').fill(p === a ? '9000000001' : '9000000002');
  }
  await a.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(a).toHaveURL(/\/a\//);
  await b.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(b.getByText(/just booked/)).toBeVisible();
});

test('a receptionist cannot open admin pages or APIs', async ({ browser, request }) => {
  const ws = await workspace(request, `E2E Roles ${Date.now()}`);
  const email = `rec-${Date.now()}@e2e.test`;
  await request.post('/api/admin/users', { data: { name: 'Priya', email, role: 'receptionist', password: 'password123' } });
  const { page } = await staffPage(browser, email);
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Analytics' })).toHaveCount(0);
  expect((await page.request.get('/api/admin/config')).status()).toBe(403);
  expect((await page.request.get('/api/admin/analytics')).status()).toBe(403);
  await page.goto('/app/queue');
  await page.getByRole('button', { name: 'Issue token' }).click();
  await expect(page.getByText('Just issued')).toBeVisible();
  void ws;
});

test('a clinic that no longer exists is not shown from the saved copy', async ({ page, request }) => {
  const ws = await workspace(request, 'Real Clinic');
  const real = await (await request.get(`/api/public/b/${ws.slug}`)).json();
  await page.goto('/');
  await page.evaluate((d) => localStorage.setItem('ql_biz_gone-clinic', JSON.stringify({ at: Date.now(), data: { ...d, name: 'Gone Clinic' } })), real);
  await page.goto('/b/gone-clinic');
  await expect(page.getByRole('alert')).toContainText('Business not found');
  await expect(page.getByText('Gone Clinic')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ql_biz_gone-clinic'))).toBeNull();
});

test('reception prints a token slip with only the slip on paper', async ({ browser, request }) => {
  const ws = await workspace(request, `Print Clinic ${Date.now()}`);
  const { page } = await staffPage(browser, ws.email);
  // Record what is on the page at print time instead of opening the real print dialog.
  await page.addInitScript(() => { (window as any).__printed = []; window.print = () => { (window as any).__printed.push(document.body.className); }; });
  await page.goto('/app/queue');
  await page.getByRole('button', { name: 'Issue token' }).click();
  await expect(page.getByText('Just issued')).toBeVisible();
  await page.getByRole('button', { name: 'Print slip' }).click();
  expect(await page.evaluate(() => (window as any).__printed)).toEqual([expect.stringContaining('printing-slip')]);
  // In print media with the slip class on, only the slip area is visible.
  await page.evaluate(() => document.body.classList.add('printing-slip'));
  await page.emulateMedia({ media: 'print' });
  const area = page.locator('.print-area');
  await expect(area).toContainText('A-001');
  await expect(area.locator('img[alt^="QR code"]')).toBeVisible();
  expect(await page.locator('a[href="/app/queue"]').first().evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden');
});

test('turned-on alerts notify the phone when it is their turn', async ({ browser, request }) => {
  const ws = await workspace(request, `Alert Clinic ${Date.now()}`);
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  // Capture notifications instead of showing them on the test machine.
  await phoneCtx.addInitScript(() => {
    (window as any).__notes = [];
    const capture = (title: string) => { (window as any).__notes.push(title); return Promise.resolve(); };
    if ('ServiceWorkerRegistration' in window) ServiceWorkerRegistration.prototype.showNotification = capture as any;
    // Headless Chromium always reports "denied"; act as a phone where the patient tapped Allow.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = () => Promise.resolve('granted');
  });
  const phone = await phoneCtx.newPage();
  await phone.goto(`/b/${ws.slug}`);
  await phone.getByRole('button', { name: 'Join queue' }).click();
  await phone.getByLabel('Your name').fill('Ishaan');
  await phone.getByLabel('Mobile number').fill('9000000004');
  await phone.getByRole('button', { name: 'Get my token' }).click();
  await phone.getByRole('button', { name: /Turn on alerts/ }).click();
  await expect(phone.getByRole('button', { name: /Turn on alerts/ })).toHaveCount(0);

  const { page: doc } = await staffPage(browser, ws.email);
  await doc.goto('/app/counter');
  await doc.getByRole('button', { name: /Room 1/ }).click();
  await doc.getByRole('button', { name: 'Open counter' }).click();
  await doc.getByRole('button', { name: /Call next · A-001/ }).click();
  await expect(phone.getByText("It's your turn")).toBeVisible({ timeout: 5000 });
  await expect.poll(() => phone.evaluate(() => (window as any).__notes)).toContain("It's your turn — A-001");
});

test('an uploaded logo appears on the clinic page', async ({ browser, request }) => {
  const ws = await workspace(request, `Logo Clinic ${Date.now()}`);
  const { page } = await staffPage(browser, ws.email);
  await page.goto('/app/settings');
  // A 1000x500 PNG, to check it is shrunk before upload.
  const png = Buffer.from(await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 1000, height: 500 }).toDataURL('image/png').split(',')[1]), 'base64');
  await page.getByLabel(/Logo/).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/saved/i)).toBeVisible();
  const pub = await browser.newPage();
  await pub.goto(`/b/${ws.slug}`);
  const img = pub.locator('img[src^="data:image/webp"]');
  await expect(img).toBeVisible();
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(256);
});
