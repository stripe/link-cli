import type {
  Balance,
  BalancesPage,
  IBalancesResource,
  ListBalancesParams,
} from '@stripe/link-sdk';
import { Box, Text } from 'ink';
import Spinner from 'ink-spinner';
import type React from 'react';
import { useCallback } from 'react';
import { useAsyncAction } from '../../hooks/use-async-action';
import { formatAmount, formatLinkAmount } from '../../utils/format-amount';

interface BalancesListProps {
  resource: IBalancesResource;
  params?: ListBalancesParams;
  onComplete: (result: BalancesPage | null) => void;
}

const COLUMN_GAP = '  ';
const SOURCE_ID_MIN = 16;
const SOURCE_ID_MAX = 48;
const NAME_MIN = 12;
const NAME_MAX = 30;
const TYPE_WIDTH = 12;
const CURRENT_WIDTH = 15;
const CURRENCY_WIDTH = 8;

function truncateCell(value: string, width: number): string {
  if (value.length <= width) {
    return value;
  }

  if (width <= 3) {
    return value.slice(0, width);
  }

  return `${value.slice(0, width - 3)}...`;
}

function formatCell(value: string, width: number): string {
  return truncateCell(value, width).padEnd(width);
}

function sourceIdWidth(balances: Balance[]): number {
  if (balances.length === 0) return SOURCE_ID_MIN;
  const maxLen = Math.max(...balances.map((b) => (b.source_id ?? '').length));
  return Math.min(SOURCE_ID_MAX, Math.max(SOURCE_ID_MIN, maxLen));
}

function accountName(balance: Balance): string {
  const name = balance.name;
  return typeof name === 'string' && name.length > 0 ? name : '-';
}

function nameWidth(balances: Balance[]): number {
  if (balances.length === 0) return NAME_MIN;
  const maxLen = Math.max(...balances.map((b) => accountName(b).length));
  return Math.min(NAME_MAX, Math.max(NAME_MIN, maxLen));
}

function investmentLines(balance: Balance): string[] {
  if (balance.type !== 'investment') return [];
  const lines = [
    `Portfolio value: ${formatAmount(balance.current, balance.currency)}`,
  ];
  for (const [label, amounts] of [
    [
      'Cash',
      balance.investment === null ? null : balance.investment?.available_cash,
    ],
    ['Margin', balance.investment === null ? null : balance.investment?.margin],
  ] as const) {
    if (amounts === undefined) continue;
    const value =
      amounts === null
        ? 'unknown'
        : Object.entries(amounts)
            .map(([currency, amount]) => formatAmount(amount, currency))
            .join(', ');
    lines.push(`${label}: ${value || 'unknown'}`);
  }
  return lines;
}

export const BalancesList: React.FC<BalancesListProps> = ({
  resource,
  params,
  onComplete,
}) => {
  const action = useCallback(() => resource.list(params), [resource, params]);
  const { status, data: page, error } = useAsyncAction(action, onComplete);
  const balances = page?.data ?? [];
  const nextCursor =
    page?.has_more && balances.length > 0
      ? balances[balances.length - 1].source_id
      : null;

  const idWidth = sourceIdWidth(balances);
  const accountNameWidth = nameWidth(balances);
  const details = balances.map((balance) =>
    investmentLines(balance).join(' · '),
  );
  const showDetails = details.some((value) => value.length > 0);
  const headers = [
    'Source name',
    'Source ID',
    'Balance type',
    'Current balance',
    'Currency',
  ];
  const widths = [
    accountNameWidth,
    idWidth,
    TYPE_WIDTH,
    CURRENT_WIDTH,
    CURRENCY_WIDTH,
  ];
  if (showDetails) {
    headers.push('Details');
    const budget =
      (process.stdout.columns ?? 140) -
      4 -
      COLUMN_GAP.length * (headers.length - 1);
    widths.push(
      Math.max(28, budget - widths.reduce((sum, width) => sum + width, 0)),
    );
    // Share limited space between names, IDs, and descriptive metadata.
    while (widths.reduce((sum, width) => sum + width, 0) > budget) {
      const candidates = [0, 1, 5].filter(
        (index) => widths[index] > headers[index].length,
      );
      if (candidates.length === 0) break;
      const widest = candidates.reduce((previous, index) =>
        widths[index] > widths[previous] ? index : previous,
      );
      widths[widest] -= 1;
    }
  }
  const formatRow = (cells: string[]) =>
    cells
      .map((cell, index) => formatCell(cell, widths[index]))
      .join(COLUMN_GAP);
  const headerRow = formatRow(headers);
  const separatorRow = '-'.repeat(headerRow.length);
  const rows = balances.map((balance, index) => {
    const cells = [
      accountName(balance),
      balance.source_id ?? '-',
      balance.type ?? '-',
      balance.current != null
        ? formatLinkAmount(balance.current, balance.currency)
        : '-',
      balance.currency ?? '-',
    ];
    if (showDetails) cells.push(details[index]);
    return formatRow(cells);
  });

  if (status === 'loading') {
    return (
      <Box>
        <Text color="cyan">
          <Spinner type="dots" /> Loading balances...
        </Text>
      </Box>
    );
  }

  if (status === 'error') {
    return (
      <Box flexDirection="column">
        <Text color="red">Failed to load balances</Text>
        <Text color="red">{error}</Text>
      </Box>
    );
  }

  if (balances.length === 0) {
    return (
      <Box>
        <Text dimColor>No balances found</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Text bold>Balances</Text>
      <Box flexDirection="column" marginTop={1} paddingX={2}>
        <Text bold>{headerRow}</Text>
        <Text dimColor>{separatorRow}</Text>
        {rows.map((row, index) => (
          <Text key={balances[index].source_id ?? `balance-${index}`}>
            {row}
          </Text>
        ))}
      </Box>
      {page?.has_more !== undefined ? (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>has_more: {String(page.has_more)}</Text>
          {typeof nextCursor === 'string' && nextCursor.length > 0 ? (
            <Text dimColor>{`next page: --starting-after ${nextCursor}`}</Text>
          ) : null}
        </Box>
      ) : null}
    </Box>
  );
};
