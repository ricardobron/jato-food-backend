import request from 'supertest';
import { app } from '@app/app';

describe('push routes — auth guard', () => {
  it('GET /push/public-key sem token → 401', async () => {
    const res = await request(app).get('/push/public-key');
    expect(res.status).toBe(401);
  });

  it('POST /push/subscribe sem token → 401', async () => {
    const res = await request(app)
      .post('/push/subscribe')
      .send({ endpoint: 'https://x/y', keys: { p256dh: 'p', auth: 'a' } });
    expect(res.status).toBe(401);
  });

  it('DELETE /push/subscribe sem token → 401', async () => {
    const res = await request(app)
      .delete('/push/subscribe')
      .send({ endpoint: 'https://x/y' });
    expect(res.status).toBe(401);
  });
});
