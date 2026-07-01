import {
  formatNotificationForSocket,
  formatNotificationForPush,
} from '@app/utils/notificationHelpers';

describe('formatNotificationForSocket', () => {
  it('monta o payload com o order_number', () => {
    const created = new Date('2026-07-01T10:00:00Z');
    const out = formatNotificationForSocket(
      { id: 'n1', message: 'O seu pedido está pronto', order_id: 'o1', created_at: created },
      42
    );
    expect(out).toEqual({
      id: 'n1',
      message: 'O seu pedido está pronto',
      order_id: 'o1',
      order_number: 42,
      created_at: created,
    });
  });
});

describe('formatNotificationForPush', () => {
  it('monta o payload de push com title JATO, body e data', () => {
    const out = formatNotificationForPush(
      { id: 'n1', message: 'O seu pedido está pronto' },
      42
    );
    expect(out).toEqual({
      title: 'JATO',
      body: 'O seu pedido está pronto',
      data: { order_number: 42, notification_id: 'n1' },
    });
  });
});
