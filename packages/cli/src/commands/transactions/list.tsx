import type {
  ITransactionsResource,
  ListTransactionsParams,
  Transaction,
  TransactionsPage,
} from '@stripe/link-sdk';
import { Box, Text } from 'ink';
import Spinner from 'ink-spinner';
import type React from 'react';
import { useCallback } from 'react';
import { useAsyncAction } from '../../hooks/use-async-action';
import { formatAmount, formatLinkAmount } from '../../utils/format-amount';

interface TransactionsListProps {
  resource: ITransactionsResource;
  params?: ListTransactionsParams;
  onComplete: (result: TransactionsPage | null) => void;
}

const COLUMN_GAP = '  ';
const DATE_WIDTH = 10;
const AMOUNT_WIDTH = 13;
const STATUS_WIDTH = 10;
const CATEGORY_WIDTH = 16;
const MIN_DESCRIPTION_WIDTH = 16;
const HORIZONTAL_PADDING = 4;

function truncateCell(value: string, width: number): string {
  if (value.length <= width) {
    return value;
  }

  if (width <= 3) {
    return value.slice(0, width);
  }

  return `${value.slice(0, width - 3)}...`;
}

function formatCell(
  value: string,
  width: number,
  align: 'left' | 'right' = 'left',
): string {
  const truncated = truncateCell(value, width);
  return align === 'right'
    ? truncated.padStart(width)
    : truncated.padEnd(width);
}

function investmentDetails(transaction: Transaction): string {
  const details = transaction.investment_details;
  if (details == null) return '';
  const parts: string[] = [];
  if (details.type) {
    parts.push(details.type.charAt(0).toUpperCase() + details.type.slice(1));
  }
  const price =
    details.unit_price == null
      ? null
      : formatAmount(details.unit_price, transaction.currency);
  if (details.quantity_decimal != null) {
    parts.push(
      price === null
        ? `Qty ${details.quantity_decimal}`
        : `${details.quantity_decimal} × ${price}`,
    );
  } else if (price !== null) {
    parts.push(`Unit price ${price}`);
  }
  if (details.fees != null && details.fees !== 0) {
    parts.push(`Fees ${formatAmount(details.fees, transaction.currency)}`);
  }
  return parts.join(' · ');
}

export const TransactionsList: React.FC<TransactionsListProps> = ({
  resource,
  params,
  onComplete,
}) => {
  const action = useCallback(() => resource.list(params), [resource, params]);
  const { status, data: page, error } = useAsyncAction(action, onComplete);
  const transactions = page?.data ?? [];
  const nextCursor =
    page?.has_more && transactions.length > 0
      ? transactions[transactions.length - 1].id
      : null;
  const terminalWidth = process.stdout.columns ?? 100;
  const details = transactions.map(investmentDetails);
  const showDetails = details.some((value) => value.length > 0);
  const descriptionWidth = Math.max(
    MIN_DESCRIPTION_WIDTH,
    terminalWidth -
      HORIZONTAL_PADDING -
      DATE_WIDTH -
      AMOUNT_WIDTH -
      STATUS_WIDTH -
      CATEGORY_WIDTH -
      COLUMN_GAP.length * 4,
  );

  const widths = [
    DATE_WIDTH,
    AMOUNT_WIDTH,
    STATUS_WIDTH,
    CATEGORY_WIDTH,
    descriptionWidth,
  ];
  if (showDetails) {
    const flexibleWidth = descriptionWidth - COLUMN_GAP.length;
    widths[4] = Math.max(
      MIN_DESCRIPTION_WIDTH,
      Math.floor(flexibleWidth * 0.4),
    );
    widths.push(Math.max(24, flexibleWidth - widths[4]));
    const availableWidth = Math.max(
      widths.length,
      terminalWidth -
        HORIZONTAL_PADDING -
        COLUMN_GAP.length * (widths.length - 1),
    );
    // Keep a single physical row even when the terminal is narrow.
    while (widths.reduce((sum, width) => sum + width, 0) > availableWidth) {
      const widest = widths.indexOf(Math.max(...widths));
      widths[widest] -= 1;
    }
  }
  const formatRow = (cells: string[]) =>
    cells
      .map((cell, index) =>
        formatCell(cell, widths[index], index === 1 ? 'right' : 'left'),
      )
      .join(COLUMN_GAP);
  const headers = ['Date', 'Amount', 'Status', 'Category', 'Description'];
  if (showDetails) headers.push('Details');
  const headerRow = formatRow(headers);
  const separatorRow = '-'.repeat(headerRow.length);
  const rows = transactions.map((txn, index) => {
    const cells = [
      txn.created_date,
      formatLinkAmount(txn.amount, txn.currency),
      txn.status,
      txn.category ?? '',
      txn.description,
    ];
    if (showDetails) cells.push(details[index]);
    return formatRow(cells);
  });

  if (status === 'loading') {
    return (
      <Box>
        <Text color="cyan">
          <Spinner type="dots" /> Loading transactions...
        </Text>
      </Box>
    );
  }

  if (status === 'error') {
    return (
      <Box flexDirection="column">
        <Text color="red">Failed to load transactions</Text>
        <Text color="red">{error}</Text>
      </Box>
    );
  }

  if (transactions.length === 0) {
    return (
      <Box>
        <Text dimColor>No transactions found</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Text bold>Transactions</Text>
      <Box flexDirection="column" marginTop={1} paddingX={2}>
        <Text bold>{headerRow}</Text>
        <Text dimColor>{separatorRow}</Text>
        {rows.map((row, index) => (
          <Text key={transactions[index].id}>{row}</Text>
        ))}
      </Box>
      {page?.has_more !== undefined ? (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>has_more: {String(page.has_more)}</Text>
          {nextCursor ? (
            <Text dimColor>{`next page: --starting-after ${nextCursor}`}</Text>
          ) : null}
        </Box>
      ) : null}
    </Box>
  );
};
