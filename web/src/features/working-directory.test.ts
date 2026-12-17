import { describe, expect, it } from 'vitest';
import type { Gateway } from '../api/gateway';
import {
  canonicalWslDirectory,
  directoryLabel,
  folderChoices,
  fromHome,
  hasFolder,
  newSessionSetup,
  posixInRoot,
  recentDirectories,
  sameDirectory,
  shellForDirectory,
  typedPath,
  typedWithin,
  wslOffered,
} from './working-directory';

type Entry = Gateway['Entry'];

function entry(name: string, kind: Entry['kind'] = 'folder', extra: Partial<Entry> = {}): Entry {
  return {
    name,
    kind,
    size: 0,
    modified: null,
    permissions: null,
    target: null,
    target_kind: null,
    hidden: name.startsWith('.'),
    ...extra,
  };
}

const session = (working_directory: string | null | undefined, updated_at: string) =>
  working_directory === undefined ? { updated_at } : { working_directory, updated_at };

describe('recent directories', () => {
  it('orders by update time and removes duplicates', () => {
    expect(
      recentDirectories([
        session('/srv', '2026-09-23T10:00:00Z'),
        session('/home/user/project', '2026-09-26T02:00:00Z'),
        session('/home/user/other', '2026-09-25T20:00:00Z'),
        session('/home/user/project/', '2026-09-25T10:00:00Z'),
      ]),
    ).toEqual(['/home/user/project', '/home/user/other', '/srv']);
  });

  it('skips sessions without a directory and respects the limit', () => {
    expect(
      recentDirectories(
        [
          session(undefined, '2026-09-26T00:00:00Z'),
          session(null, '2026-09-26T00:00:00Z'),
          session('  ', '2026-09-26T00:00:00Z'),
          session('/a', '2026-09-25T00:00:00Z'),
          session('/b', '2026-09-24T00:00:00Z'),
          session('/c', '2026-09-23T00:00:00Z'),
        ],
        2,
      ),
    ).toEqual(['/a', '/b']);
  });

  it('keeps the server order for equal or unreadable timestamps', () => {
    expect(
      recentDirectories([
        session('/first', 'invalid'),
        session('/second', 'invalid'),
        session('/third', '2026-09-26T00:00:00Z'),
      ]),
    ).toEqual(['/third', '/first', '/second']);
  });
});

describe('directory labels', () => {
  it('separates the final component from its parent', () => {
    expect(directoryLabel('/home/user/project')).toEqual({
      name: 'project',
      parent: '/home/user',
    });
    expect(directoryLabel('/home/user/project/')).toEqual({
      name: 'project',
      parent: '/home/user',
    });
    expect(directoryLabel('/srv')).toEqual({ name: 'srv', parent: '/' });
    expect(directoryLabel('C:\\Users\\user')).toEqual({ name: 'user', parent: 'C:\\Users' });
  });

  it('keeps roots and bare names whole', () => {
    expect(directoryLabel('/')).toEqual({ name: '/', parent: '' });
    expect(directoryLabel('//')).toEqual({ name: '/', parent: '' });
    expect(directoryLabel('C:\\')).toEqual({ name: 'C:\\', parent: '' });
    expect(directoryLabel('project')).toEqual({ name: 'project', parent: '' });
  });

  it('compares directories without trailing separators', () => {
    expect(sameDirectory('/home/user/project/', ' /home/user/project')).toBe(true);
    expect(sameDirectory('/home/user/project', '/home/user/projects')).toBe(false);
  });
});

describe('typed paths', () => {
  it('lists the folder typed so far for the name after it', () => {
    expect(typedPath('/home/user/pro')).toEqual({ folder: '/home/user/', name: 'pro' });
    expect(typedPath(' /home/user/ ')).toEqual({ folder: '/home/user/', name: '' });
    expect(typedPath('/')).toEqual({ folder: '/', name: '' });
    expect(typedPath('~/pro')).toEqual({ folder: '~/', name: 'pro' });
    expect(typedPath('~')).toEqual({ folder: '~', name: '' });
  });

  it('splits Windows paths at either separator', () => {
    expect(typedPath('C:\\Users\\us')).toEqual({ folder: 'C:\\Users\\', name: 'us' });
    expect(typedPath('D:/Projects/x')).toEqual({ folder: 'D:/Projects/', name: 'x' });
    expect(typedPath('C:\\')).toEqual({ folder: 'C:\\', name: '' });
    expect(typedPath('~\\Doc')).toEqual({ folder: '~\\', name: 'Doc' });
  });

  it('keeps a backslash in a Unix name', () => {
    expect(typedPath('/srv/a\\b')).toEqual({ folder: '/srv/', name: 'a\\b' });
    expect(typedPath('~/a\\b')).toEqual({ folder: '~/', name: 'a\\b' });
  });

  it('lists a dot folder itself', () => {
    expect(typedPath('/home/user/..')).toEqual({ folder: '/home/user/..', name: '' });
    expect(typedPath('~/.')).toEqual({ folder: '~/.', name: '' });
    expect(typedPath('~/.config')).toEqual({ folder: '~/', name: '.config' });
  });

  it('takes nothing Meka could not', () => {
    expect(typedPath('')).toBeUndefined();
    expect(typedPath('projects/x')).toBeUndefined();
    expect(typedPath('C:')).toBeUndefined();
    expect(typedPath('~user/x')).toBeUndefined();
  });
});

describe('paths typed in a folder', () => {
  it('reads a name or a path without a root as within the folder', () => {
    expect(typedWithin('/home/user', 'pro')).toBe('/home/user/pro');
    expect(typedWithin('/home/user/', 'src/comp')).toBe('/home/user/src/comp');
    expect(typedWithin('/home/user', '../other')).toBe('/home/user/../other');
    expect(typedWithin('/', 'srv')).toBe('/srv');
    expect(typedWithin('~', 'notes')).toBe('~/notes');
  });

  it('is the folder itself where nothing is typed', () => {
    expect(typedWithin('/home/user', '')).toBe('/home/user/');
    expect(typedWithin('/home/user', '  ')).toBe('/home/user/');
    expect(typedWithin('C:\\Users', '')).toBe('C:\\Users\\');
  });

  it('takes a path from a root or home as it is', () => {
    expect(typedWithin('/home/user', '/etc/ss')).toBe('/etc/ss');
    expect(typedWithin('/home/user', ' ~/notes ')).toBe('~/notes');
    expect(typedWithin('C:\\Users', 'D:\\Work')).toBe('D:\\Work');
  });

  it('writes a path within a Windows folder with its separator', () => {
    expect(typedWithin('C:\\Users\\me', 'src/app')).toBe('C:\\Users\\me\\src\\app');
    expect(typedWithin('C:\\', 'Users')).toBe('C:\\Users');
  });
});

describe('folder choices', () => {
  const entries = [
    entry('src'),
    entry('Projects'),
    entry('projects-old'),
    entry('.config'),
    entry('AppData', 'folder', { hidden: true }),
    entry('notes.txt', 'file'),
    entry('link', 'symlink', { target_kind: 'folder' }),
    entry('broken', 'symlink', { target_kind: null }),
  ];
  const names = (name: string) => folderChoices(entries, name).map((each) => each.name);

  it('offers folders and links to them, not hidden ones, until a name is typed', () => {
    expect(names('')).toEqual(['link', 'Projects', 'projects-old', 'src']);
  });

  it('narrows to the names typed, case aside, hidden ones included', () => {
    expect(names('pro')).toEqual(['Projects', 'projects-old']);
    expect(names('.')).toEqual(['.config']);
    expect(names('app')).toEqual(['AppData']);
    expect(names('notes')).toEqual([]);
  });

  it('finds a folder by its whole name, its case aside on Windows', () => {
    expect(hasFolder(entries, 'Projects', false)).toBe(true);
    expect(hasFolder(entries, 'projects', false)).toBe(false);
    expect(hasFolder(entries, 'projects', true)).toBe(true);
    expect(hasFolder(entries, 'proj', false)).toBe(false);
    expect(hasFolder(entries, 'notes.txt', false)).toBe(false);
  });
});

describe('paths from home', () => {
  it('writes a path within home from ~', () => {
    expect(fromHome('/home/user/projects/x', '/home/user')).toBe('~/projects/x');
    expect(fromHome('/home/user', '/home/user/')).toBe('~');
    expect(fromHome('C:\\Users\\me\\Work', 'C:\\Users\\me')).toBe('~\\Work');
  });

  it('leaves a path outside home, or with no home known, as it is', () => {
    expect(fromHome('/home/username', '/home/user')).toBe('/home/username');
    expect(fromHome('/srv/x', '/home/user')).toBe('/srv/x');
    expect(fromHome('/srv/x', undefined)).toBe('/srv/x');
    expect(fromHome('/srv/x', '/')).toBe('/srv/x');
  });
});

describe('session shell settlement', () => {
  it('settles a WSL folder on the wsl shell and a native one on nothing picked', () => {
    expect(shellForDirectory('\\\\wsl.localhost\\voidlinux-glibc\\home\\mazen', '')).toBe('wsl');
    expect(shellForDirectory('\\\\wsl$\\Ubuntu\\home\\dev', '')).toBe('wsl');
    expect(shellForDirectory('C:\\Users\\mazen', '')).toBe('');
    expect(shellForDirectory('', '')).toBe('');
  });

  it('keeps an explicitly picked shell over the folder it settles on', () => {
    expect(shellForDirectory('\\\\wsl.localhost\\Ubuntu\\home\\dev', 'managed')).toBe('managed');
    expect(shellForDirectory('C:\\Users\\mazen', 'wsl')).toBe('wsl');
    expect(shellForDirectory('', 'host')).toBe('host');
  });

  it('sends the settled shell with a WSL folder, and none with a native one', () => {
    expect(
      newSessionSetup(
        { workingDirectory: '\\\\wsl.localhost\\Ubuntu\\home\\dev', shell: '' },
        'wsl',
      ),
    ).toEqual({ workingDirectory: '\\\\wsl.localhost\\Ubuntu\\home\\dev', shell: 'wsl' });
    expect(newSessionSetup({ workingDirectory: 'C:\\Users\\mazen', shell: '' }, '')).toEqual({
      workingDirectory: 'C:\\Users\\mazen',
      shell: undefined,
    });
    expect(newSessionSetup({ workingDirectory: '', shell: '' }, '')).toEqual({
      workingDirectory: undefined,
      shell: undefined,
    });
    // The picked shell stands over the settlement, as the picker shows it.
    expect(
      newSessionSetup(
        { workingDirectory: '\\\\wsl.localhost\\Ubuntu\\home\\dev', shell: 'managed' },
        'wsl',
      ),
    ).toEqual({ workingDirectory: '\\\\wsl.localhost\\Ubuntu\\home\\dev', shell: 'managed' });
  });

  it('names a WSL pick in the one spelling whatever alias it came by', () => {
    expect(canonicalWslDirectory('\\\\wsl$\\Ubuntu\\home\\dev')).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\dev',
    );
    expect(canonicalWslDirectory('//wsl.localhost/Ubuntu/home/dev')).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\dev',
    );
    expect(canonicalWslDirectory('C:\\Users\\mazen')).toBe('C:\\Users\\mazen');
  });
});

describe('WSL directories', () => {
  it('offers the advertised distributions only where the filesystem is known shared', () => {
    const offer = (parts: Partial<Parameters<typeof wslOffered>[0]>) =>
      wslOffered({
        advertised: ['Ubuntu', 'Debian'],
        reachable: true,
        shared: true,
        ...parts,
      });
    expect(offer({})).toBe(true);
    // The knowledge is the deployment's, not the listing's: a share that happens to list under
    // the same name is not co-location.
    expect(offer({ shared: false })).toBe(false);
    expect(offer({ reachable: false })).toBe(false);
    expect(offer({ advertised: undefined })).toBe(false);
    expect(offer({ advertised: [] })).toBe(false);
  });

  it('encodes a POSIX path inside a distribution as the one UNC spelling', () => {
    expect(posixInRoot('\\\\wsl.localhost\\Ubuntu', '/home/dev/Build Tools')).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\dev\\Build Tools',
    );
    expect(posixInRoot('\\\\wsl$\\Ubuntu', '/home/./dev/../src')).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\src',
    );
    // The distribution root is addressable; the chooser keeps it from being chosen.
    expect(posixInRoot('\\\\wsl.localhost\\Ubuntu', '/')).toBe('\\\\wsl.localhost\\Ubuntu');
  });

  it('reports what it cannot address', () => {
    expect(posixInRoot('\\\\wsl.localhost\\Ubuntu', 'home/dev')).toBeUndefined();
    expect(posixInRoot('\\\\wsl.localhost\\Ubuntu', '')).toBeUndefined();
    expect(posixInRoot('\\\\wsl.localhost\\Ubuntu', '/home/\u0000dev')).toBeUndefined();
  });
});
