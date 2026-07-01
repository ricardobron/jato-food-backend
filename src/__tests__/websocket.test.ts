const emitMock = jest.fn();
const toMock = jest.fn(() => ({ emit: emitMock }));
const useMock = jest.fn();
const onMock = jest.fn();

jest.mock('socket.io', () => ({
  Server: jest.fn().mockImplementation(() => ({
    use: useMock,
    on: onMock,
    to: toMock,
  })),
}));

jest.mock('@app/lib/prisma', () => ({
  __esModule: true,
  default: {
    connections: { findMany: jest.fn() },
  },
}));

import prisma from '@app/lib/prisma';
import { setupWebsocket, notifyClientSocket } from '@app/websocket';

describe('notifyClientSocket', () => {
  beforeAll(() => {
    setupWebsocket({} as any);
  });

  it('não faz broadcast quando o cliente não tem sockets ativos (Connections vazio)', async () => {
    (prisma.connections.findMany as jest.Mock).mockResolvedValue([]);

    await notifyClientSocket({
      user_id: 'u1',
      notification: {
        id: 'n1',
        message: 'Olá',
        order_id: 'o1',
        order_number: 1,
        created_at: new Date(),
      },
    });

    expect(toMock).not.toHaveBeenCalled();
    expect(emitMock).not.toHaveBeenCalled();
  });

  it('emite apenas para os socket_ids do cliente, nunca para admin', async () => {
    (prisma.connections.findMany as jest.Mock).mockResolvedValue([
      { socket_id: 's1' },
      { socket_id: 's2' },
    ]);

    const notification = {
      id: 'n2',
      message: 'O seu pedido está pronto',
      order_id: 'o2',
      order_number: 2,
      created_at: new Date(),
    };

    await notifyClientSocket({ user_id: 'u2', notification });

    expect(toMock).toHaveBeenCalledWith(['s1', 's2']);
    expect(toMock).not.toHaveBeenCalledWith(
      expect.arrayContaining(['admin'])
    );
    expect(emitMock).toHaveBeenCalledWith('client_notification', notification);
  });
});
