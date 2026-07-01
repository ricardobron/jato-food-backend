import request from 'supertest';
import { app } from '@app/app';

describe('notification routes — auth guard', () => {
  it('POST /notification sem token → 401', async () => {
    const res = await request(app)
      .post('/notification')
      .send({ order_id: 'x', message: 'Olá' });
    expect(res.status).toBe(401);
  });

  it('GET /notification sem token → 401', async () => {
    const res = await request(app).get('/notification');
    expect(res.status).toBe(401);
  });

  it('PATCH /notification/read sem token → 401', async () => {
    const res = await request(app).patch('/notification/read');
    expect(res.status).toBe(401);
  });
});
