import request from 'supertest';
import { app } from '@app/app';

describe('app smoke', () => {
  it('responde 401 sem token em GET /order', async () => {
    const res = await request(app).get('/order');
    expect(res.status).toBe(401);
  });
});
