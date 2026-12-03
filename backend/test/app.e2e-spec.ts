import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers/test-app.js';

describe('AppController (e2e)', () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await createTestApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it('/ (GET) is public and returns the health message', async () => {
    const response = await t.http().get('/').expect(200);
    expect(response.body).toEqual({ success: true, data: 'Medical Records MVP is running' });
  });

  it('protected routes require authentication', async () => {
    await t.http().get('/patients').expect(401);
  });
});
