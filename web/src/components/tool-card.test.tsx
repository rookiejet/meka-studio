import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ToolCard, ToolCatalogEntry } from './tool-card';

it('shows the primary argument in the heading while retaining full arguments and results', () => {
  const html = renderToStaticMarkup(
    <ToolCard
      name="shell_execute"
      input={{ command: 'pwd', timeout_ms: 30000 }}
      status="Completed"
      isError={false}
    >
      <p>Tool result</p>
    </ToolCard>,
  );
  expect(html).toContain('<code>pwd</code>');
  expect(html).toMatch(/<svg[^>]*lucide-square-terminal[^>]*tool-symbol/);
  expect(html).toContain('timeout_ms');
  expect(html).toContain('30000');
  expect(html).toContain('<p>Tool result</p>');
  expect(html).toContain('Completed');
});

it('renders server summaries as text rather than markup or Markdown', () => {
  const html = renderToStaticMarkup(
    <ToolCard
      name="mcp__server__query"
      input={{ hidden: 'another argument' }}
      displaySummary={'<img src=x onerror=alert(1)> **plain**'}
      status="Running"
      isError={false}
    >
      {null}
    </ToolCard>,
  );
  expect(html).toContain('&lt;img');
  expect(html).toContain('**plain**');
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<strong>');
});

it('keeps unknown and argument-free tools bare and preserves their error state', () => {
  const html = renderToStaticMarkup(
    <ToolCard name="unknown_tool" input={{ path: '/not guessed' }} status="Error" isError>
      {null}
    </ToolCard>,
  );
  expect(html).not.toContain('tool-argument');
  expect(html).toContain('tool-error');
  expect(html).toContain('unknown_tool');
  expect(html).toContain('Error');
});

it('lists a shell_execute entry’s command routes and leaves a tool without routes unchanged', () => {
  const routed = renderToStaticMarkup(
    <ToolCatalogEntry
      tool={{
        name: 'shell_execute',
        description: 'Runs a command.',
        deferred: false,
        required_permission: 'read',
        routes: [
          { route: 'wsl', alias: 'Ubuntu', required_permission: 'read' },
          {
            route: 'ssh',
            alias: 'redstar',
            required_permission: 'unrestricted',
            required_network: 'host',
          },
        ],
      }}
    />,
  );
  expect(routed).toContain('<code>wsl</code> · Ubuntu · read</span>');
  expect(routed).toContain('<code>ssh</code> · redstar · unrestricted · host network</span>');
  const bare = renderToStaticMarkup(
    <ToolCatalogEntry
      tool={{
        name: 'read_file',
        description: 'Reads a file.',
        deferred: false,
        required_permission: 'read',
      }}
    />,
  );
  expect(bare).toBe(
    '<article class="tool-catalog-entry"><h3>read_file <span class="badge">read</span></h3><p>Reads a file.</p></article>',
  );
});
