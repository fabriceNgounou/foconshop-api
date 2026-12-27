import {
  AuthService,
  MAX_OTP_ATTEMPTS,
  MAX_RESET_CODES_PER_DAY,
} from './auth.service';

type Row = Record<string, any>;

/** Petite table en mémoire, avec les seuls filtres utilisés par AuthService. */
function table(rows: Row[]) {
  const matches = (row: Row, where: Row = {}) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond?.lt !== undefined) return row[key] < cond.lt;
      if (cond?.gt !== undefined) return row[key] > cond.gt;
      return row[key] === cond;
    });
  const apply = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      row[key] = value?.increment ? row[key] + value.increment : value;
    }
  };
  const find = (where: Row) => rows.filter((row) => matches(row, where));
  // Comme Prisma : on reçoit une copie, pas la ligne elle-même
  const copy = (row?: Row) => (row ? { ...row } : null);
  return {
    rows,
    findUnique: async ({ where }: Row) => copy(find(where)[0]),
    findFirst: async ({ where }: Row) =>
      copy(find(where).sort((a, b) => b.createdAt - a.createdAt)[0]),
    count: async ({ where }: Row) => find(where).length,
    create: async ({ data }: Row) => {
      const row = {
        id: `r${rows.length + 1}`,
        attempts: 0,
        isUsed: false,
        createdAt: new Date(),
        ...data,
      };
      rows.push(row);
      return copy(row);
    },
    update: async ({ where, data }: Row) => {
      const row = find(where)[0];
      apply(row, data);
      return copy(row);
    },
    updateMany: async ({ where, data }: Row) => {
      const found = find(where);
      found.forEach((row) => apply(row, data));
      return { count: found.length };
    },
    delete: async ({ where }: Row) => {
      const row = find(where)[0];
      rows.splice(rows.indexOf(row), 1);
      return copy(row);
    },
    deleteMany: async ({ where }: Row) => {
      const found = find(where);
      found.forEach((row) => rows.splice(rows.indexOf(row), 1));
      return { count: found.length };
    },
  };
}

const EMAIL = 'client@example.test';
const GOOD = '123456';
const BAD = '000000';

describe('Limite des essais de code', () => {
  let prisma: Record<string, ReturnType<typeof table>>;
  let email: Record<string, jest.Mock>;
  let service: AuthService;

  const reset = (over: Row = {}) => ({
    id: 'r1',
    email: EMAIL,
    otpCode: GOOD,
    otpExpiry: new Date(Date.now() + 600_000),
    isUsed: false,
    attempts: 0,
    createdAt: new Date(),
    ...over,
  });

  beforeEach(() => {
    prisma = {
      user: table([{ id: 1, email: EMAIL, password: 'ancien' }]),
      passwordReset: table([]),
      pendingRegistration: table([]),
      order: { ...table([]), updateMany: jest.fn() },
    };
    email = {
      sendOtpEmail: jest.fn(),
      sendPasswordResetOtp: jest.fn(),
      sendPasswordResetConfirmation: jest.fn(),
    };
    service = new AuthService(
      prisma as any,
      { sign: () => 'cle' } as any,
      { addPoints: jest.fn() } as any,
      email as any,
    );
  });

  const verify = (otpCode: string) =>
    service.verifyResetOtp({ email: EMAIL, otpCode });
  const change = (otpCode: string) =>
    service.resetPassword({ email: EMAIL, otpCode, newPassword: 'Nouveau1!' });
  const password = () => prisma.user.rows[0].password;

  it('change le mot de passe avec le bon code, une seule fois', async () => {
    prisma.passwordReset.rows.push(reset());
    await verify(GOOD);
    await change(GOOD);
    expect(password()).not.toBe('ancien');
    await expect(change(GOOD)).rejects.toThrow('Invalid or expired');
  });

  it('accepte quatre fautes de frappe avant le bon code', async () => {
    prisma.passwordReset.rows.push(reset());
    for (let i = 0; i < MAX_OTP_ATTEMPTS - 1; i++) {
      await expect(verify(BAD)).rejects.toThrow('Invalid or expired');
    }
    await verify(GOOD);
    await change(GOOD);
    expect(password()).not.toBe('ancien');
  });

  it('bloque même le bon code après cinq essais, sur les deux routes', async () => {
    prisma.passwordReset.rows.push(reset());
    for (let i = 0; i < MAX_OTP_ATTEMPTS; i++) {
      await expect((i % 2 ? verify : change)(BAD)).rejects.toThrow();
    }
    await expect(verify(GOOD)).rejects.toThrow('Invalid or expired');
    await expect(change(GOOD)).rejects.toThrow('Invalid or expired');
    expect(password()).toBe('ancien');
  });

  it('bloque aussi des essais envoyés en même temps', async () => {
    prisma.passwordReset.rows.push(reset());
    await Promise.allSettled(Array.from({ length: 50 }, () => verify(BAD)));
    expect(prisma.passwordReset.rows[0].attempts).toBe(MAX_OTP_ATTEMPTS);
    await expect(change(GOOD)).rejects.toThrow('Invalid or expired');
  });

  it('refuse un code expiré', async () => {
    prisma.passwordReset.rows.push(reset({ otpExpiry: new Date(0) }));
    await expect(change(GOOD)).rejects.toThrow('expired');
    expect(password()).toBe('ancien');
  });

  it('limite le nombre de codes par jour, sans annuler le dernier', async () => {
    for (let i = 0; i < MAX_RESET_CODES_PER_DAY + 3; i++) {
      await service.forgotPassword({ email: EMAIL });
    }
    expect(email.sendPasswordResetOtp).toHaveBeenCalledTimes(
      MAX_RESET_CODES_PER_DAY,
    );
    const last = email.sendPasswordResetOtp.mock.calls.at(-1)[1];
    await expect(verify(last)).resolves.toMatchObject({ valid: true });
  });

  it("applique la même limite au renvoi d'un code", async () => {
    const old = new Date(Date.now() - 3 * 60_000);
    for (let i = 0; i < MAX_RESET_CODES_PER_DAY; i++) {
      prisma.passwordReset.rows.push(reset({ id: `r${i}`, createdAt: old }));
    }
    await service.resendResetOtp(EMAIL);
    expect(email.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('autorise de nouveau après 24 h', async () => {
    const yesterday = new Date(Date.now() - 25 * 3_600_000);
    for (let i = 0; i < MAX_RESET_CODES_PER_DAY; i++) {
      prisma.passwordReset.rows.push(
        reset({ id: `r${i}`, createdAt: yesterday }),
      );
    }
    await service.forgotPassword({ email: EMAIL });
    expect(email.sendPasswordResetOtp).toHaveBeenCalledTimes(1);
  });

  it("limite les essais à l'inscription, puis accepte un nouveau code", async () => {
    const signup = 'nouveau@example.test';
    prisma.pendingRegistration.rows.push(reset({ email: signup }));
    const register = (otpCode: string) =>
      service.verifyOtpAndRegister({ email: signup, otpCode });
    for (let i = 0; i < MAX_OTP_ATTEMPTS; i++) {
      await expect(register(BAD)).rejects.toThrow('Invalid OTP code');
    }
    await expect(register(GOOD)).rejects.toThrow('Too many attempts');
    expect(prisma.user.rows).toHaveLength(1);

    await service.resendOtp(signup);
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    await register(email.sendOtpEmail.mock.calls[0][1]);
    expect(prisma.user.rows).toHaveLength(2);
    // Les commandes passées avec cette adresse, et elles seules, le rejoignent.
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: null,
          guestEmail: { equals: signup, mode: 'insensitive' },
        },
      }),
    );
  });
});
