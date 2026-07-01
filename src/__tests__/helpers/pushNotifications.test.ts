jest.mock('web-push', () => ({
  __esModule: true,
  default: {
    setVapidDetails: jest.fn(),
    sendNotification: jest.fn(),
  },
}));

jest.mock('@app/lib/prisma', () => ({
  __esModule: true,
  default: {
    pushSubscription: {
      findMany: jest.fn(),
      delete: jest.fn(),
    },
  },
}));

import webpush from 'web-push';
import prisma from '@app/lib/prisma';
import { notifyClientPush } from '@app/utils/pushNotifications';

const mockSendNotification = webpush.sendNotification as jest.Mock;

const payload = {
  title: 'JATO',
  body: 'Olá',
  data: { order_number: 1, notification_id: 'n1' },
};

const sub = (endpoint: string) => ({
  id: `id-${endpoint}`,
  endpoint,
  p256dh: 'p',
  auth: 'a',
});

describe('notifyClientPush', () => {
  it('não envia nada quando o user não tem subscriptions', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([]);

    await notifyClientPush({ user_id: 'u1', payload });

    expect(mockSendNotification).not.toHaveBeenCalled();
  });

  it('envia para todas as subscriptions do user', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([
      sub('e1'),
      sub('e2'),
    ]);
    mockSendNotification.mockResolvedValue({ statusCode: 201 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(mockSendNotification).toHaveBeenCalledTimes(2);
    expect(mockSendNotification).toHaveBeenCalledWith(
      { endpoint: 'e1', keys: { p256dh: 'p', auth: 'a' } },
      JSON.stringify(payload)
    );
  });

  it('apaga a subscription quando o envio devolve 410', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    mockSendNotification.mockRejectedValue({ statusCode: 410 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'e1' },
    });
  });

  it('apaga a subscription quando o envio devolve 404', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    mockSendNotification.mockRejectedValue({ statusCode: 404 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'e1' },
    });
  });

  it('não apaga nem faz throw noutros erros (ex: 500)', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([sub('e1')]);
    mockSendNotification.mockRejectedValue({ statusCode: 500 });

    await expect(notifyClientPush({ user_id: 'u1', payload })).resolves.toBeUndefined();
    expect(prisma.pushSubscription.delete).not.toHaveBeenCalled();
  });

  it('entrega a subscription boa mesmo que outra falhe', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockResolvedValue([
      sub('bad'),
      sub('good'),
    ]);
    mockSendNotification
      .mockRejectedValueOnce({ statusCode: 410 })
      .mockResolvedValueOnce({ statusCode: 201 });

    await notifyClientPush({ user_id: 'u1', payload });

    expect(mockSendNotification).toHaveBeenCalledTimes(2);
    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({
      where: { endpoint: 'bad' },
    });
  });

  it('nunca faz throw mesmo que a leitura das subscriptions falhe (DB down)', async () => {
    (prisma.pushSubscription.findMany as jest.Mock).mockRejectedValue(
      new Error('db down')
    );

    await expect(notifyClientPush({ user_id: 'u1', payload })).resolves.toBeUndefined();

    expect(mockSendNotification).not.toHaveBeenCalled();
    expect(prisma.pushSubscription.delete).not.toHaveBeenCalled();
  });
});
