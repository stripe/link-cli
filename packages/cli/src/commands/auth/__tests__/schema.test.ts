import { Cli, z } from 'incur';
import { describe, expect, it } from 'vitest';
import { createAuthOptions } from '../schema';

const publicActions = [
  'read_balances',
  'read_external_transactions',
  'read_link_transactions',
  'read_source_details',
];

describe.each([false, true])('auth schemas with investments %s', (enabled) => {
  const schemas = createAuthOptions(enabled);

  it.each(['loginOptions', 'upgradeOptions'] as const)(
    'accepts explicit holdings but rejects unknown actions in %s',
    async (name) => {
      const schema = schemas[name];
      expect(
        schema.parse({ sourceActions: ['read_holdings'] }).sourceActions,
      ).toEqual(['read_holdings']);
      const invalid = schema.safeParse({ sourceActions: ['read_unknown'] });
      expect(invalid.success).toBe(false);
      if (!invalid.success) {
        expect(
          JSON.stringify(invalid.error.issues).includes('read_holdings'),
        ).toBe(enabled);
      }
      const cli = Cli.create('test', {
        options: schema,
        run: (c) => c.options,
      });
      let stdout = '';
      await cli.serve(
        ['--source-actions', 'read_holdings', '--format', 'json'],
        {
          stdout: (text) => {
            stdout += text;
          },
          exit: (code) => expect(code).toBe(0),
        },
      );
      expect(JSON.parse(stdout).sourceActions).toEqual(['read_holdings']);
    },
  );

  it.each(['loginOptions', 'upgradeOptions'] as const)(
    'advertises only the selected actions in %s array items',
    (name) => {
      const schema = z.toJSONSchema(schemas[name]);
      const actions = schema.properties?.sourceActions;
      expect(actions).toMatchObject({
        type: 'array',
        items: {
          type: 'string',
          enum: [...publicActions, ...(enabled ? ['read_holdings'] : [])],
        },
      });
      expect(JSON.stringify(schema).includes('read_holdings')).toBe(enabled);
    },
  );
});
