import request from 'supertest';
import { app } from '@app/app';

describe('finance routes — auth guard', () => {
  it('GET /finance/summary sem token → 401', async () => {
    const res = await request(app).get('/finance/summary');
    expect(res.status).toBe(401);
  });

  it('GET /finance/summary?from&to sem token → 401', async () => {
    const res = await request(app)
      .get('/finance/summary')
      .query({ from: '2026-07-01', to: '2026-07-07' });
    expect(res.status).toBe(401);
  });
});
