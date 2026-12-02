import { Cli, z } from 'incur';
import { describe, expect, it } from 'vitest';
import { createAuthOptions } from '../schema';

describe.each([false, true])(
  'auth source-action discovery (investments=%s)',
  (enabled) => {
    const schemas = createAuthOptions(enabled);

    it.each(['loginOptions', 'upgradeOptions'] as const)(
      'accepts explicit holdings access and rejects unknown actions in %s',
      async (name) => {
        const cli = Cli.create('test', {
          options: schemas[name],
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
        const invalid = schemas[name].safeParse({
          sourceActions: ['read_unknown'],
        });
        expect(invalid.success).toBe(false);
        if (!invalid.success) {
          expect(
            JSON.stringify(invalid.error.issues).includes('read_holdings'),
          ).toBe(enabled);
        }
      },
    );

    it.each(['loginOptions', 'upgradeOptions'] as const)(
      'advertises the selected actions in %s help and array-item schema',
      async (name) => {
        const cli = Cli.create('test', {
          options: schemas[name],
          run: () => ({}),
        });
        let help = '';
        await cli.serve(['--help'], {
          stdout: (text) => {
            help += text;
          },
        });
        expect(help).toContain('read_balances');
        expect(help.includes('read_holdings')).toBe(enabled);
        const schema = z.toJSONSchema(schemas[name]);
        const actions = schema.properties?.sourceActions;
        expect(actions).toMatchObject({
          type: 'array',
          items: {
            type: 'string',
            enum: enabled
              ? expect.arrayContaining(['read_holdings'])
              : expect.not.arrayContaining(['read_holdings']),
          },
        });
        expect(JSON.stringify(actions).includes('read_holdings')).toBe(enabled);
        expect(JSON.stringify(actions)).toContain('read_balances');
      },
    );
  },
);
