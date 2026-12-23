import type {
  Holding,
  HoldingsPage,
  IHoldingsResource,
  ListHoldingsParams,
} from '@stripe/link-sdk';
import { Box, Text, useApp } from 'ink';
import Spinner from 'ink-spinner';
import { useCallback } from 'react';
import { useAsyncAction } from '../../hooks/use-async-action';
import { formatLinkAmount } from '../../utils/format-amount';
import { investmentApiError } from '../../utils/investment-api-error';
import { sanitizeText } from '../../utils/sanitize-text';
import { posixShellQuote } from '../../utils/shell-quote';

interface HoldingsListProps {
  resource: IHoldingsResource;
  params: ListHoldingsParams;
  onComplete: (page: HoldingsPage | null) => void;
  onError?: (error: unknown) => void;
}

function sharedValue(values: (string | null | undefined)[]): string | null {
  const first = values[0];
  return first && values.every((value) => value === first) ? first : null;
}

function holdingsTable(holdings: Holding[], terminalWidth: number) {
  const description = sharedValue(
    holdings.map((holding) => holding.description),
  );
  const date = sharedValue(holdings.map((holding) => holding.as_of_date));
  const rows = holdings.map((holding) => [
    holding.ticker_symbol
      ? [holding.ticker_symbol, holding.security_name]
          .filter(Boolean)
          .join(' · ')
      : holding.security_name || '—',
    String(holding.quantity),
    Object.entries(holding.total_market_value)
      .map(([currency, amount]) => formatLinkAmount(amount, currency))
      .join(', ') || '—',
    holding.id,
    [
      holding.type,
      holding.position_type,
      !description ? holding.description : null,
      !date && holding.as_of_date ? `as of ${holding.as_of_date}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
  ]);
  const headers = ['Security', 'Quantity', 'Market value', 'Holding ID'];
  const showDetails = rows.some((row) => row[4].length > 0);
  if (showDetails) headers.push('Details');
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length)),
  );
  const securityMinimum = Math.max(
    headers[0].length,
    ...holdings.map((holding) => holding.ticker_symbol?.length ?? 0),
  );
  widths[0] = Math.min(widths[0], Math.max(32, securityMinimum));
  if (showDetails) widths[4] = Math.min(widths[4], 60);
  const budget = terminalWidth - 4 - 2 * (headers.length - 1);
  // Shorten descriptive text first; quantities, values, and IDs stay copyable.
  while (widths.reduce((sum, width) => sum + width, 0) > budget) {
    const canShrinkSecurity = widths[0] > securityMinimum;
    const canShrinkDetails = showDetails && widths[4] > headers[4].length;
    if (!canShrinkSecurity && !canShrinkDetails) break;
    const index =
      canShrinkDetails && (!canShrinkSecurity || widths[4] >= widths[0])
        ? 4
        : 0;
    widths[index] -= 1;
  }
  const formatRow = (cells: string[]) =>
    headers
      .map((_, index) => {
        const value = cells[index];
        const width = widths[index];
        const text =
          value.length > width ? `${value.slice(0, width - 3)}...` : value;
        return index === 1 || index === 2
          ? text.padStart(width)
          : text.padEnd(width);
      })
      .join('  ');
  return {
    description,
    date,
    header: formatRow(headers),
    rows: rows.map(formatRow),
  };
}

export function HoldingsList({
  resource,
  params,
  onComplete,
  onError,
}: HoldingsListProps) {
  const { exit } = useApp();
  const action = useCallback(async () => {
    try {
      return await resource.list(params);
    } catch (error) {
      onError?.(error);
      const details = investmentApiError(error, 'list holdings');
      const message =
        details?.message ??
        sanitizeText(
          error instanceof Error ? error.message : 'Failed to load holdings',
        );
      const command = details?.cta?.commands[0]?.command;
      throw new Error(
        command ? `${message}\nUpgrade access: link-cli ${command}` : message,
      );
    }
  }, [resource, params, onError]);
  const {
    status,
    data: page,
    error,
  } = useAsyncAction<HoldingsPage>(action, (result) => {
    onComplete(result);
    exit();
  });
  if (status === 'loading')
    return (
      <Text color="cyan">
        <Spinner type="dots" /> Loading holdings...
      </Text>
    );
  if (status === 'error')
    return (
      <Box flexDirection="column">
        <Text color="red">Failed to load holdings</Text>
        <Text color="red">{error}</Text>
      </Box>
    );
  const holdings = page?.data ?? [];
  const table = holdingsTable(holdings, process.stdout.columns ?? 140);
  const isBackward = params.ending_before !== undefined;
  const nextId = isBackward ? holdings[0]?.id : holdings.at(-1)?.id;
  const nextCursorOption = isBackward ? '--ending-before' : '--starting-after';
  return (
    <Box flexDirection="column">
      <Text bold>Holdings</Text>
      <Text dimColor>Source: {sanitizeText(params.source)}</Text>
      {table.description ? (
        <Text dimColor>Description: {table.description}</Text>
      ) : null}
      {table.date ? <Text dimColor>Snapshot date: {table.date}</Text> : null}
      {holdings.length === 0 ? (
        <Text dimColor>No holdings found</Text>
      ) : (
        <Box flexDirection="column" marginTop={1} paddingX={2}>
          <Text bold>{table.header}</Text>
          <Text dimColor>{'-'.repeat(table.header.length)}</Text>
          {table.rows.map((row, index) => (
            <Text key={holdings[index].id}>{row}</Text>
          ))}
        </Box>
      )}
      <Box flexDirection="column" marginTop={1}>
        <Text dimColor>has_more: {String(page?.has_more ?? false)}</Text>
        {page?.has_more && nextId ? (
          <Text dimColor>
            next page: {nextCursorOption} {posixShellQuote(nextId)}
          </Text>
        ) : null}
      </Box>
    </Box>
  );
}
