import 'dotenv/config';
import request from 'supertest';
import { sign } from 'jsonwebtoken';

import authConfig from '@config/auth';
import { app } from '@app/app';
import prisma from '@app/lib/prisma';
import * as ws from '@app/websocket';

// Stub out socket.io — io is never set up in the test process, so calls to
// updateOrderSocket / createOrderSocket would throw on `io.to(...)`.
jest.mock('@app/websocket', () => ({
  createOrderSocket: jest.fn().mockResolvedValue(undefined),
  updateOrderSocket: jest.fn().mockResolvedValue(undefined),
  paymentCreatedSocket: jest.fn(),
  setupWebsocket: jest.fn(),
}));

// NOTE: These three tests share DB state and MUST run in order (relies on --runInBand).
describe('createPayment — integration (lote2)', () => {
  let adminId: string;
  let customerId: string;
  let productAId: string;
  let productBId: string;
  let tableId: string;
  let orderId: string;
  let itemAId: string;
  let itemBId: string;
  let token: string;

  // ── Seed ────────────────────────────────────────────────────────────────────
  beforeAll(async () => {
    // Admin user (must exist in DB with role ADMIN so the middleware passes)
    const admin = await prisma.user.create({
      data: {
        email: `int-admin-${Date.now()}@test.internal`,
        role: 'ADMIN',
      },
    });
    adminId = admin.id;

    // Customer user
    const customer = await prisma.user.create({
      data: { phone_number: `+351912${Date.now().toString().slice(-6)}` },
    });
    customerId = customer.id;

    // Products
    const productA = await prisma.products.create({
      data: { name: 'Int-Test Product A', price: 10 },
    });
    productAId = productA.id;

    const productB = await prisma.products.create({
      data: { name: 'Int-Test Product B', price: 2.5 },
    });
    productBId = productB.id;

    // Table (high number to avoid clashing with seed data)
    const table = await prisma.tables.create({
      data: { number: 990001, pin: '9999' },
    });
    tableId = table.id;

    // Order (status Preparing, total = 20 + 5 = 25)
    const order = await prisma.order.create({
      data: {
        order_number: 990001,
        total: 25,
        user_id: customerId,
        table_id: tableId,
        status: 'Preparing',
      },
    });
    orderId = order.id;

    // Item A — price 10, qty 2 → 20
    const itemA = await prisma.orderItem.create({
      data: {
        order_id: orderId,
        product_id: productAId,
        price: 10,
        quantity: 2,
        paid: false,
      },
    });
    itemAId = itemA.id;

    // Item B — price 2.5, qty 2 → 5
    const itemB = await prisma.orderItem.create({
      data: {
        order_id: orderId,
        product_id: productBId,
        price: 2.5,
        quantity: 2,
        paid: false,
      },
    });
    itemBId = itemB.id;

    // JWT signed exactly as the middleware expects
    token = sign({}, authConfig.jwt.secret, {
      subject: JSON.stringify({ user_id: adminId }),
    });
  });

  // ── Cleanup ─────────────────────────────────────────────────────────────────
  afterAll(async () => {
    try {
      // 1. order_items hold FKs to orders AND payments — delete first
      await prisma.orderItem.deleteMany({ where: { order_id: orderId } });
      // 2. payments hold FK to users
      await prisma.payment.deleteMany({ where: { user_id: customerId } });
      // 3. order holds FKs to users + tables
      await prisma.order.delete({ where: { id: orderId } });
      // 4. table
      await prisma.tables.delete({ where: { id: tableId } });
      // 5. products
      await prisma.products.deleteMany({
        where: { id: { in: [productAId, productBId] } },
      });
      // 6. users
      await prisma.user.deleteMany({
        where: { id: { in: [adminId, customerId] } },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  // ── Tests ───────────────────────────────────────────────────────────────────

  it('1. Partial Cash payment → 200 + correct amount/change; DB state correct', async () => {
    const res = await request(app)
      .post('/order/payment')
      .set('Authorization', 'Bearer ' + token)
      .send({ order_item_ids: [itemAId], mode: 'Cash', received: 50 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ amount: 20, change: 30 });

    // Payment row
    const payments = await prisma.payment.findMany({
      where: { user_id: customerId, admin_id: adminId, mode: 'Cash', amount: 20 },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].received).toBe(50);
    expect(payments[0].change).toBe(30);

    // socket emitted once for the one affected order
    expect(ws.updateOrderSocket).toHaveBeenCalledTimes(1);
    expect(ws.paymentCreatedSocket).toHaveBeenCalledTimes(1);

    // itemA paid, payment_id set
    const rowA = await prisma.orderItem.findUnique({ where: { id: itemAId } });
    expect(rowA!.paid).toBe(true);
    expect(rowA!.payment_id).toBe(payments[0].id);

    // itemB still unpaid
    const rowB = await prisma.orderItem.findUnique({ where: { id: itemBId } });
    expect(rowB!.paid).toBe(false);

    // order still Preparing (not all items paid)
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order!.status).toBe('Preparing');
  });

  it('2. Completing payment (Online) → 200; order status flips to Paid', async () => {
    const res = await request(app)
      .post('/order/payment')
      .set('Authorization', 'Bearer ' + token)
      .send({ order_item_ids: [itemBId], mode: 'Online' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ amount: 5, change: null });

    const payments = await prisma.payment.findMany({
      where: { user_id: customerId, admin_id: adminId, mode: 'Online', amount: 5 },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].received).toBeNull();
    expect(payments[0].change).toBeNull();

    // socket emitted once for the one affected order
    expect(ws.updateOrderSocket).toHaveBeenCalledTimes(1);
    expect(ws.paymentCreatedSocket).toHaveBeenCalledTimes(1);

    // itemB now paid
    const rowB = await prisma.orderItem.findUnique({ where: { id: itemBId } });
    expect(rowB!.paid).toBe(true);

    // order flipped to Paid
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order!.status).toBe('Paid');
  });

  it('3. Already-paid item rejected → non-2xx; transaction rolled back (no new Payment)', async () => {
    const countBefore = await prisma.payment.count({
      where: { user_id: customerId },
    });

    const res = await request(app)
      .post('/order/payment')
      .set('Authorization', 'Bearer ' + token)
      .send({ order_item_ids: [itemAId], mode: 'Cash', received: 50 });

    expect(res.status).not.toBe(200);
    expect(res.status).toBeGreaterThanOrEqual(400);

    const countAfter = await prisma.payment.count({
      where: { user_id: customerId },
    });
    expect(countAfter).toBe(countBefore);
  });
});
