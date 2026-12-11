import type {
  Holding,
  HoldingsPage,
  IHoldingsResource,
} from '@stripe/link-sdk';
import { LinkApiError } from '@stripe/link-sdk';
import { render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeResource } from '../../../utils/resource-factory';
import { HoldingsList } from '../list';

const holding: Holding = {
  id: 'fchold_1',
  source_id: 'csmrpd_1',
  description: null,
  security_name: null,
  total_market_value: { usd: 12500 },
  quantity: 0.25,
  as_of_date: null,
  position_type: 'long',
  type: 'crypto',
};
function makeResource(page: HoldingsPage) {
  return sanitizeResource({
    list: vi.fn(async () => page),
  } as IHoldingsResource);
}

const originalColumns = Object.getOwnPropertyDescriptor(
  process.stdout,
  'columns',
);

function renderPage(data: Holding[], width = 160) {
  Object.defineProperty(process.stdout, 'columns', {
    configurable: true,
    value: width,
  });
  const result = render(
    <HoldingsList
      resource={makeResource({ data, has_more: false })}
      params={{ source: 'csmrpd_1' }}
      onComplete={() => {}}
    />,
  );
  Object.defineProperty(result.stdout, 'columns', { value: width });
  result.stdout.emit('resize');
  return result;
}

afterEach(() => {
  if (originalColumns)
    Object.defineProperty(process.stdout, 'columns', originalColumns);
  else Reflect.deleteProperty(process.stdout, 'columns');
});

describe('holdings list component', () => {
  it('shows sparse snapshots, crypto, and a next-page hint after one request', async () => {
    const list = vi.fn(async () => ({ data: [holding], has_more: true }));
    const resource = sanitizeResource({ list });
    const onComplete = vi.fn();
    const { lastFrame } = render(
      <HoldingsList
        resource={resource}
        params={{ source: 'csmrpd_1' }}
        onComplete={onComplete}
      />,
    );
    await vi.waitFor(() => {
      expect(lastFrame()).not.toContain('unknown');
      expect(lastFrame()).toContain('Quantity');
      expect(lastFrame()).toContain('Holding ID');
      expect(lastFrame()).toContain('0.25');
      expect(lastFrame()).toContain('crypto · long');
      expect(lastFrame()).toContain('$125.00');
      expect(lastFrame()).toContain('next page: --starting-after fchold_1');
    });
    await vi.waitFor(
      () =>
        expect(onComplete).toHaveBeenCalledWith({
          data: [holding],
          has_more: true,
        }),
      { timeout: 2000 },
    );
    expect(list).toHaveBeenCalledOnce();
  });

  it.each([80, 100, 160])(
    'renders aligned rows with full IDs and numeric observations at width %i',
    async (width) => {
      const first = {
        ...holding,
        id: 'fchold_1UivV2BecgRACOKo4sDFPb7u',
        ticker_symbol: 'VMFXX',
        security_name: 'A very long security name that should be shortened',
        quantity: 4088.32,
        total_market_value: { usd: 408832 },
      };
      const second = {
        ...holding,
        id: 'fchold_1UivV2BecgRACOKo6PfsazIW',
        ticker_symbol: 'BND',
        quantity: 2543.9016,
        total_market_value: { usd: 17970121 },
      };
      const { lastFrame } = renderPage([first, second], width);
      await vi.waitFor(() => {
        const frame = lastFrame() ?? '';
        expect(frame).toContain('Details');
        expect(frame).not.toContain('unknown');
        const lines = frame.split('\n');
        const rows = lines.filter((line) => line.includes('fchold_'));
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain(first.id);
        expect(rows[1]).toContain(second.id);
        expect(rows[0]).toContain('VMFXX');
        expect(rows[1]).toContain('BND');
        expect(rows[0]).toContain('4088.32');
        expect(rows[1]).toContain('2543.9016');
        expect(rows[0]).toContain('$4,088.32');
        expect(rows[1]).toContain('$179,701.21');
        expect(rows[0].indexOf('4088.32') + '4088.32'.length).toBe(
          rows[1].indexOf('2543.9016') + '2543.9016'.length,
        );
        expect(rows[0].indexOf('$4,088.32') + '$4,088.32'.length).toBe(
          rows[1].indexOf('$179,701.21') + '$179,701.21'.length,
        );
        for (const line of lines)
          expect(line.length).toBeLessThanOrEqual(width);
        expect(frame.match(/Source: csmrpd_1/g)).toHaveLength(1);
      });
    },
  );

  it('shows shared description and snapshot date once above the table', async () => {
    const { lastFrame } = renderPage([
      {
        ...holding,
        ticker_symbol: 'BND',
        description: 'JOINT_TENANTS_WROS',
        as_of_date: '2026-11-30',
      },
      {
        ...holding,
        id: 'fchold_2',
        security_name: 'Bond fund',
        description: 'JOINT_TENANTS_WROS',
        as_of_date: '2026-11-30',
      },
    ]);
    await vi.waitFor(() => {
      const frame = lastFrame() ?? '';
      expect(frame.match(/JOINT_TENANTS_WROS/g)).toHaveLength(1);
      expect(frame.match(/2026-11-30/g)).toHaveLength(1);
      expect(frame).toContain('Snapshot date: 2026-11-30');
      expect(frame).toContain('Bond fund');
      expect(frame).toContain('BND');
      expect(frame.indexOf('Description:')).toBeLessThan(
        frame.indexOf('Security'),
      );
    });
  });

  it('keeps differing descriptions and dates in row details and preserves multiple currencies', async () => {
    const { lastFrame } = renderPage(
      [
        {
          ...holding,
          ticker_symbol: 'BND',
          description: 'First account',
          as_of_date: '2026-11-30',
          total_market_value: { usd: 12500, eur: 0 },
        },
        { ...holding, id: 'fchold_2', description: null, as_of_date: null },
      ],
      200,
    );
    await vi.waitFor(() => {
      const frame = lastFrame() ?? '';
      const row =
        frame.split('\n').find((line) => line.includes('fchold_1')) ?? '';
      expect(row).toContain('First account');
      expect(row).toContain('as of 2026-11-30');
      expect(row).toContain('$125.00, €0.00');
      expect(frame).not.toContain('Description:');
      expect(frame).not.toContain('Snapshot date:');
      expect(frame).not.toContain('unknown');
    });
  });

  it('formats total market value in a two decimal currency like IDR', async () => {
    const { lastFrame } = renderPage(
      [{ ...holding, total_market_value: { idr: 1000050 } }],
      200,
    );
    await vi.waitFor(() => {
      const row =
        (lastFrame() ?? '')
          .split('\n')
          .find((line) => line.includes('fchold_1')) ?? '';
      expect(row).toContain('IDR\u00a010,000.50');
    });
  });

  it('omits an empty Details column and uses a dash for an unidentified security', async () => {
    const { lastFrame } = renderPage([
      { ...holding, type: '', position_type: '' },
    ]);
    await vi.waitFor(() => {
      const frame = lastFrame() ?? '';
      expect(frame).toContain('Holding ID');
      expect(frame).not.toContain('Details');
      expect(frame).toMatch(/—\s+0\.25/);
    });
  });
  it.each([
    {
      direction: 'default forward',
      params: { source: 'csmrpd_1' },
      hint: 'next page: --starting-after fchold_last',
    },
    {
      direction: 'explicit forward',
      params: { source: 'csmrpd_1', starting_after: 'fchold_before' },
      hint: 'next page: --starting-after fchold_last',
    },
    {
      direction: 'backward',
      params: { source: 'csmrpd_1', ending_before: 'fchold_after' },
      hint: 'next page: --ending-before fchold_first',
    },
    {
      direction: 'backward with an empty cursor',
      params: { source: 'csmrpd_1', ending_before: '' },
      hint: 'next page: --ending-before fchold_first',
    },
  ])(
    'continues $direction pagination from its page boundary',
    async ({ params, hint }) => {
      const page = {
        data: [
          { ...holding, id: 'fchold_first' },
          { ...holding, id: 'fchold_last' },
        ],
        has_more: true,
      };
      const list = vi.fn(async () => page);
      const resource = sanitizeResource({ list });
      const { lastFrame } = render(
        <HoldingsList
          resource={resource}
          params={params}
          onComplete={() => {}}
        />,
      );
      await vi.waitFor(() => expect(lastFrame()).toContain(hint));
      expect(list).toHaveBeenCalledOnce();
      expect(list).toHaveBeenCalledWith(params);
    },
  );
  it.each([false, true])(
    'shows an empty page without a cursor when has_more is %s',
    async (has_more) => {
      const resource = makeResource({ data: [], has_more });
      const { lastFrame } = render(
        <HoldingsList
          resource={resource}
          params={{ source: 'csmrpd_1' }}
          onComplete={() => {}}
        />,
      );
      await vi.waitFor(() => {
        expect(lastFrame()).toContain('No holdings found');
        expect(lastFrame()).toContain(`has_more: ${has_more}`);
        expect(lastFrame()).not.toContain('next page:');
      });
    },
  );
  it('omits the next-page hint on a final nonempty page', async () => {
    const resource = makeResource({ data: [holding], has_more: false });
    const { lastFrame } = render(
      <HoldingsList
        resource={resource}
        params={{ source: 'csmrpd_1', ending_before: 'fchold_after' }}
        onComplete={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(lastFrame()).toContain('has_more: false');
      expect(lastFrame()).not.toContain('next page:');
    });
  });
  it('sanitizes descriptions and quotes a hostile next cursor', async () => {
    const resource = makeResource({
      data: [
        {
          ...holding,
          id: 'fchold_$(printf PWNED)',
          description: '\x1b[2JHidden\rText',
          security_name: 'Future',
          as_of_date: '2026-11-15',
          type: 'future',
        },
      ],
      has_more: true,
    });
    const { lastFrame } = render(
      <HoldingsList
        resource={resource}
        params={{ source: 'csmrpd_1' }}
        onComplete={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(lastFrame()).toContain('Description: HiddenText');
      expect(lastFrame()).toContain('Snapshot date: 2026-11-15');
      expect(lastFrame()).toContain(
        "next page: --starting-after 'fchold_$(printf PWNED)'",
      );
      expect(lastFrame()).not.toContain('\x1b[2J');
      expect(lastFrame()).not.toContain('\r');
    });
  });
  it('quotes a hostile first-row cursor for backward pagination', async () => {
    const resource = makeResource({
      data: [
        { ...holding, id: 'fchold_$(printf PWNED)' },
        { ...holding, id: 'fchold_last' },
      ],
      has_more: true,
    });
    const { lastFrame } = render(
      <HoldingsList
        resource={resource}
        params={{ source: 'csmrpd_1', ending_before: 'fchold_after' }}
        onComplete={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(lastFrame()).toContain(
        "next page: --ending-before 'fchold_$(printf PWNED)'",
      );
    });
  });
  it('shows sanitized permission remediation without initiating auth', async () => {
    const error = new LinkApiError('raw-body-secret', {
      status: 403,
      rawBody: 'raw-body-secret',
      details: {
        error: {
          code: 'missing_permissions',
          message: '\x1b[2JRead\rDenied',
          authorization_remediation: {
            authorization_details: [
              { type: 'source', actions: ['read_holdings'] },
            ],
          },
        },
      },
    });
    const resource = {
      list: vi.fn(async () => {
        throw error;
      }),
    };
    const onError = vi.fn();
    const { lastFrame } = render(
      <HoldingsList
        resource={resource}
        params={{ source: 'csmrpd_1' }}
        onComplete={() => {}}
        onError={onError}
      />,
    );
    await vi.waitFor(() => {
      expect(lastFrame()).toContain('ReadDenied');
      expect(lastFrame()).toContain(
        'Upgrade access: link-cli auth upgrade --source-actions read_holdings',
      );
      expect(lastFrame()).not.toContain('raw-body-secret');
      expect(lastFrame()).not.toContain('\x1b[2J');
    });
    expect(resource.list).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(error);
  });
});
