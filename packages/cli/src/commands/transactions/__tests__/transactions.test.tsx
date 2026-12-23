import type {
  ITransactionsResource,
  Transaction,
  TransactionsPage,
} from '@stripe/link-sdk';
import { render } from 'ink-testing-library';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeResource } from '../../../utils/resource-factory';
import { TransactionsList } from '../list';

const ESCAPE_PAYLOAD = '\x1b[2JEvil\rText';
const CLEAN_TEXT = 'EvilText';

function makeResource(page: TransactionsPage): ITransactionsResource {
  return sanitizeResource({
    list: vi.fn(async () => page),
  } as unknown as ITransactionsResource);
}

function renderAtWidth(tree: Parameters<typeof render>[0], width: number) {
  const result = render(tree);
  // ink-testing-library otherwise always renders into a 100-column stream.
  Object.defineProperty(result.stdout, 'columns', { value: width });
  result.stdout.emit('resize');
  return result;
}

function transaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'lbctxn_1',
    source_id: null,
    amount: -979,
    currency: 'usd',
    created_date: '2026-06-08',
    description: 'Chase',
    origin: 'external_connection',
    category: 'credit_card_payment',
    status: 'succeeded',
    ...overrides,
  };
}

describe('transactions list component', () => {
  it('renders transaction descriptions and amounts', async () => {
    const resource = makeResource({
      data: [transaction()],
    });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      const frame = lastFrame();
      expect(frame).toContain('Date');
      expect(frame).toContain('Amount');
      expect(frame).toContain('Status');
      expect(frame).toContain('Category');
      expect(frame).toContain('Description');
      expect(frame).toContain('Chase');
      expect(frame).toContain('$9.79');
      expect(frame).toContain('2026-06-08');
    });
  });

  it('renders an empty state when there are no transactions', async () => {
    const resource = makeResource({ data: [] });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      expect(lastFrame()).toContain('No transactions found');
    });
  });

  it('sanitizes escape sequences in transaction fields', async () => {
    const resource = makeResource({
      data: [transaction({ description: ESCAPE_PAYLOAD })],
    });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      const frame = lastFrame();
      expect(frame).toContain(CLEAN_TEXT);
      expect(frame).not.toContain('\x1b[2J');
      expect(frame).not.toContain('\r');
    });
  });

  it('leaves the category column blank when category is null', async () => {
    const resource = makeResource({
      data: [
        transaction({
          id: 'lbctxn_2',
          amount: 72900,
          created_date: '2026-05-29',
          description: 'Zelle Transfer from Francesca Piretto',
          category: null,
        }),
      ],
    });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      const frame = lastFrame();
      expect(frame).toContain('Zelle Transfer from Francesca Piretto');
      expect(frame).toMatch(/succeeded\s{16,}Zelle Transfer/);
      expect(frame).not.toContain('null');
      expect(frame).not.toContain(' - ');
    });
  });

  it('renders pagination metadata when available', async () => {
    const resource = makeResource({
      data: [transaction({ id: 'lbctxn_3' })],
      has_more: true,
    });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      const frame = lastFrame();
      expect(frame).toContain('has_more: true');
      expect(frame).toContain('--starting-after lbctxn_3');
    });
  });

  it('renders has_more false without a next-page hint', async () => {
    const resource = makeResource({
      data: [transaction({ id: 'lbctxn_4' })],
      has_more: false,
    });

    const { lastFrame } = render(
      <TransactionsList resource={resource} onComplete={() => {}} />,
    );

    await vi.waitFor(() => {
      const frame = lastFrame();
      expect(frame).toContain('has_more: false');
      expect(frame).not.toContain('--starting-after');
    });
  });

  it('preserves the baseline transaction frame byte-for-byte when details are omitted', async () => {
    const { lastFrame } = render(
      <TransactionsList
        resource={makeResource({ data: [transaction()], has_more: false })}
        onComplete={() => {}}
      />,
    );
    await vi.waitFor(() =>
      expect(lastFrame()).toBe(
        'Transactions\n\n  Date               Amount  Status      Category          Description\n  ------------------------------------------------------------------------------------------------\n  2026-06-08         -$9.79  succeeded   credit_card_p...  Chase\n\nhas_more: false',
      ),
    );
  });

  it.each([
    [
      {
        type: 'reinvest',
        quantity_decimal: '0.1000000001',
        unit_price: 1234,
        fees: 7,
      },
      'Reinvest · 0.1000000001 × $12.34 · Fees $0.07',
    ],
    [{ type: 'buy' }, 'Buy'],
    [{ quantity_decimal: '0', unit_price: 0, fees: 0 }, '0 × $0.00'],
    [{ quantity_decimal: '0.1000000001' }, 'Qty 0.1000000001'],
    [{ unit_price: 1234 }, 'Unit price $12.34'],
    [{ fees: 7 }, 'Fees $0.07'],
  ])(
    'shows sparse investment details without numeric quantity conversion: %j',
    async (investment_details, expected) => {
      Object.defineProperty(process.stdout, 'columns', {
        configurable: true,
        value: 160,
      });
      try {
        const { lastFrame } = renderAtWidth(
          <TransactionsList
            resource={makeResource({
              data: [transaction({ investment_details })],
            })}
            onComplete={() => {}}
          />,
          160,
        );
        await vi.waitFor(() => {
          const frame = lastFrame() ?? '';
          expect(frame).toContain('Details');
          const row = frame
            .split('\n')
            .find((line) => line.includes('2026-06-08'));
          expect(row).toContain(expected);
          expect(frame).not.toContain('unknown');
          expect(frame).not.toContain('Investment:');
          expect(frame).not.toContain('Fees $0.00');
        });
      } finally {
        Object.defineProperty(process.stdout, 'columns', {
          configurable: true,
          value: undefined,
        });
      }
    },
  );

  it('formats investment unit price and fees in a two decimal currency like IDR', async () => {
    Object.defineProperty(process.stdout, 'columns', {
      configurable: true,
      value: 160,
    });
    try {
      const { lastFrame } = renderAtWidth(
        <TransactionsList
          resource={makeResource({
            data: [
              transaction({
                amount: -50050,
                currency: 'idr',
                investment_details: { unit_price: 123450, fees: 750 },
              }),
            ],
          })}
          onComplete={() => {}}
        />,
        160,
      );
      await vi.waitFor(() => {
        const row = (lastFrame() ?? '')
          .split('\n')
          .find((line) => line.includes('2026-06-08'));
        expect(row).toContain('-IDR\u00a0500.50');
        expect(row).toContain(
          'Unit price IDR\u00a01,234.50 · Fees IDR\u00a07.50',
        );
      });
    } finally {
      Object.defineProperty(process.stdout, 'columns', {
        configurable: true,
        value: undefined,
      });
    }
  });

  it.each([
    undefined,
    null,
    {},
    { type: null, quantity_decimal: null, unit_price: null, fees: null },
    { fees: 0 },
  ])(
    'omits the Details column when the page has no displayable details: %j',
    async (investment_details) => {
      const { lastFrame } = render(
        <TransactionsList
          resource={makeResource({
            data: [transaction({ investment_details })],
          })}
          onComplete={() => {}}
        />,
      );
      await vi.waitFor(() => {
        expect(lastFrame()).toContain('Chase');
        expect(lastFrame()).not.toContain('Details');
        expect(lastFrame()).not.toContain('unknown');
      });
    },
  );

  it.each([80, 100, 160])(
    'keeps mixed transactions on single aligned rows at width %i',
    async (width) => {
      const descriptor = Object.getOwnPropertyDescriptor(
        process.stdout,
        'columns',
      );
      Object.defineProperty(process.stdout, 'columns', {
        configurable: true,
        value: width,
      });
      try {
        const { lastFrame } = renderAtWidth(
          <TransactionsList
            resource={makeResource({
              data: [
                transaction({
                  description: 'Groceries',
                  investment_details: undefined,
                }),
                transaction({
                  id: 'lbctxn_2',
                  description: 'REINVESTMENT',
                  investment_details: {
                    type: 'buy',
                    quantity_decimal: '9.14',
                    unit_price: 7122,
                  },
                }),
                transaction({
                  id: 'lbctxn_3',
                  description: 'Transfer',
                  investment_details: null,
                }),
              ],
              has_more: true,
            })}
            onComplete={() => {}}
          />,
          width,
        );
        await vi.waitFor(() => {
          const frame = lastFrame() ?? '';
          expect(frame).toContain('Details');
          const lines = frame.split('\n');
          const header = lines.find((line) => line.includes('Details')) ?? '';
          const detailsOffset = header.indexOf('Details');
          const rows = lines.filter((line) => line.includes('2026-06-08'));
          expect(rows).toHaveLength(3);
          expect(rows[0].slice(detailsOffset).trim()).toBe('');
          expect(rows[1].slice(detailsOffset)).toMatch(/^Buy/);
          expect(rows[2].slice(detailsOffset).trim()).toBe('');
          for (const line of lines)
            expect(line.length).toBeLessThanOrEqual(width);
          expect(frame).toContain('--starting-after lbctxn_3');
          if (width === 160) expect(rows[1]).toContain('Buy · 9.14 × $71.22');
        });
      } finally {
        if (descriptor)
          Object.defineProperty(process.stdout, 'columns', descriptor);
        else Reflect.deleteProperty(process.stdout, 'columns');
      }
    },
  );
});
