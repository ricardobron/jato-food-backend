import request from 'supertest';
import { app } from '@app/app';

describe('order admin routes — auth guard', () => {
  it('POST /order/admin sem token → 401', async () => {
    const res = await request(app)
      .post('/order/admin')
      .send({ table_number: '1', phone_number: '912345678', products: [] });
    expect(res.status).toBe(401);
  });

  it('PATCH /order/:id/items sem token → 401', async () => {
    const res = await request(app)
      .patch('/order/abc/items')
      .send({ products: [] });
    expect(res.status).toBe(401);
  });

  it('PATCH /order/:id/status sem token → 401', async () => {
    const res = await request(app)
      .patch('/order/abc/status')
      .send({ status: 'Paid' });
    expect(res.status).toBe(401);
  });
});
