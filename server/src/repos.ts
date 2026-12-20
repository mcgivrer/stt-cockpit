// Clone en lecture seule de chaque dépôt de projet, pour l'explorateur et les diffs de revue (RG_33_09, RG_34_06).
// Les identifiants du dépôt sont ceux du compte qui fait tourner le serveur ; ils ne quittent jamais le cockpit.
// Uniquement des commandes git typées, sans shell ; références et chemins sont validés avant usage.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Problem, type Project } from './projects.ts';

const REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
const MAX_FILE = 1024 * 1024;
const MAX_PATCH = 200 * 1024;

function git(cwd: string, args: string[], opts: { maxBuffer?: number; encoding?: 'buffer' } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'buffer', maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024, timeout: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`git ${args[0]} : ${String(stderr).trim() || err.message}`));
        else resolve(stdout as Buffer);
      },
    );
  });
}

const text = async (cwd: string, args: string[]) => (await git(cwd, args)).toString('utf8').trimEnd();

/** Chemin dans le dépôt : relatif, sans `..`, sans barre initiale. */
function cleanPath(p: string | undefined): string {
  const s = (p ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (s.split('/').some((x) => x === '..' || x === '.')) throw new Problem(400, 'invalid', 'Chemin invalide.');
  return s;
}

export interface TreeEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'link' | 'submodule';
  size: number | null;
}

export class Repos {
  root: string;
  /** Dernière mise à jour par projet : un fetch au plus toutes les 30 s. */
  private fetched = new Map<string, number>();
  private busy = new Map<string, Promise<string>>();

  constructor(root: string) {
    this.root = root;
  }

  /** Clone miroir du projet, à jour à 30 s près. */
  ensure(p: Project, force = false): Promise<string> {
    const running = this.busy.get(p.id);
    if (running) return running;
    const job = this.sync(p, force).finally(() => this.busy.delete(p.id));
    this.busy.set(p.id, job);
    return job;
  }

  private async sync(p: Project, force: boolean): Promise<string> {
    const dir = join(this.root, `${p.id}.git`);
    try {
      if (!existsSync(join(dir, 'HEAD'))) {
        mkdirSync(this.root, { recursive: true });
        if (p.repo_url.startsWith('-')) throw new Error('adresse de dépôt invalide');
        await git(this.root, ['clone', '--mirror', '--quiet', '--', p.repo_url, `${p.id}.git`]);
        this.fetched.set(p.id, Date.now());
      } else {
        if ((await text(dir, ['remote', 'get-url', 'origin'])) !== p.repo_url) await git(dir, ['remote', 'set-url', 'origin', p.repo_url]);
        if (force || Date.now() - (this.fetched.get(p.id) ?? 0) > 30_000) {
          await git(dir, ['remote', 'update', '--prune']);
          this.fetched.set(p.id, Date.now());
        }
      }
      return dir;
    } catch (e) {
      throw new Problem(503, 'repo_unavailable', `Dépôt du projet inaccessible depuis le cockpit : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Une branche vient d'être poussée (fin d'une tâche) : le prochain accès relit le dépôt, sans attendre les 30 s. */
  stale(p: Project): void {
    this.fetched.delete(p.id);
  }

  /** Après une fusion : le prochain accès relit le dépôt. */
  async refresh(p: Project): Promise<void> {
    await this.ensure(p, true);
  }

  private async commit(dir: string, ref: string): Promise<string> {
    if (!REF.test(ref)) throw new Problem(400, 'invalid', 'Référence invalide.');
    try {
      return await text(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    } catch {
      throw new Problem(404, 'not_found', `Branche ou commit introuvable : ${ref}.`);
    }
  }

  /** Comme `commit`, mais une référence absente fait relire le dépôt une fois : une tâche vient peut-être de pousser sa branche. */
  private async resolve(p: Project, dir: string, ref: string): Promise<string> {
    try {
      return await this.commit(dir, ref);
    } catch (e) {
      if (!(e instanceof Problem) || e.status !== 404 || Date.now() - (this.fetched.get(p.id) ?? 0) < 2_000) throw e;
      await this.ensure(p, true);
      return this.commit(dir, ref);
    }
  }

  async branches(p: Project): Promise<Array<{ name: string; head: string; date: string; subject: string }>> {
    const dir = await this.ensure(p);
    const out = await text(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%09%(objectname)%09%(committerdate:iso-strict)%09%(subject)', 'refs/heads']);
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [name, head, date, ...subject] = l.split('\t');
        return { name, head, date, subject: subject.join('\t') };
      });
  }

  async tree(p: Project, ref: string | undefined, path: string | undefined): Promise<{ ref: string; commit: string; path: string; entries: TreeEntry[] }> {
    const dir = await this.ensure(p);
    const r = ref || p.main_branch;
    const commit = await this.resolve(p, dir, r);
    const at = cleanPath(path);
    let out: string;
    try {
      out = (await git(dir, ['ls-tree', '-z', '-l', at ? `${commit}:${at}` : commit])).toString('utf8');
    } catch {
      throw new Problem(404, 'not_found', `Dossier introuvable : ${at}.`);
    }
    const entries: TreeEntry[] = out
      .split('\0')
      .filter(Boolean)
      .map((l) => {
        const [meta, name] = l.split('\t');
        const [mode, kind, , size] = meta.split(/\s+/);
        const type: TreeEntry['type'] = kind === 'tree' ? 'dir' : kind === 'commit' ? 'submodule' : mode === '120000' ? 'link' : 'file';
        return { name, path: at ? `${at}/${name}` : name, type, size: size === '-' ? null : Number(size) };
      })
      .sort((a, b) => (a.type === 'dir') === (b.type === 'dir') ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1);
    return { ref: r, commit, path: at, entries };
  }

  async file(p: Project, ref: string | undefined, path: string | undefined): Promise<{ ref: string; commit: string; path: string; size: number; binary: boolean; truncated: boolean; content: string | null }> {
    const dir = await this.ensure(p);
    const r = ref || p.main_branch;
    const commit = await this.resolve(p, dir, r);
    const at = cleanPath(path);
    if (!at) throw new Problem(400, 'invalid', 'Chemin de fichier attendu.');
    let size: number;
    try {
      if ((await text(dir, ['cat-file', '-t', `${commit}:${at}`])) !== 'blob') throw new Error('pas un fichier');
      size = Number(await text(dir, ['cat-file', '-s', `${commit}:${at}`]));
    } catch {
      throw new Problem(404, 'not_found', `Fichier introuvable : ${at}.`);
    }
    const buf = await git(dir, ['cat-file', 'blob', `${commit}:${at}`], { maxBuffer: size + 1024 });
    const head = buf.subarray(0, Math.min(buf.length, 8000));
    const binary = head.includes(0);
    const truncated = !binary && buf.length > MAX_FILE;
    return { ref: r, commit, path: at, size, binary, truncated, content: binary ? null : buf.subarray(0, MAX_FILE).toString('utf8') };
  }

  /**
   * Commits pour l'explorateur : de toutes les branches (`ref` absent, avec la branche par laquelle chacun est atteint),
   * d'une référence, ou seulement ceux d'une branche qui ne sont pas sur la principale (`ahead`). `since` en ms.
   */
  async log(p: Project, opts: { ref?: string; ahead?: boolean; since?: number; limit?: number }): Promise<Array<{ sha: string; branch: string | null; author: string; at: number; subject: string; files: string[] }>> {
    const dir = await this.ensure(p);
    const limit = Math.min(500, Math.max(1, Math.floor(opts.limit ?? 30)));
    const args = ['log', `--max-count=${limit}`, '--no-color', '--name-only', '--format=%x1e%H%x1f%S%x1f%an%x1f%at%x1f%s'];
    if (opts.since && Number.isFinite(opts.since)) args.push(`--since=@${Math.floor(opts.since / 1000)}`);
    if (opts.ref) {
      const head = await this.resolve(p, dir, opts.ref);
      args.push(head);
      if (opts.ahead && opts.ref !== p.main_branch) args.push(`^${await this.commit(dir, p.main_branch)}`);
    } else args.push('--all', '--source');
    const out = (await git(dir, args, { maxBuffer: 32 * 1024 * 1024 })).toString('utf8');
    return out
      .split('\x1e')
      .filter((c) => c.trim())
      .map((c) => {
        const [head, ...files] = c.split('\n');
        const [sha, source, author, at, subject] = head.split('\x1f');
        return { sha, branch: source ? source.replace(/^refs\/heads\//, '') : null, author, at: Number(at) * 1000, subject, files: files.filter(Boolean) };
      });
  }

  /** Diff d'une branche depuis son point de départ sur la branche principale (vue « demande de fusion »). */
  async diff(p: Project, branch: string): Promise<{ base: string; head: string; files: Array<{ path: string; status: string }>; patch: string; truncated: boolean }> {
    const dir = await this.ensure(p);
    const main = await this.commit(dir, p.main_branch);
    const head = await this.resolve(p, dir, branch);
    const base = await text(dir, ['merge-base', main, head]).catch(() => main);
    const files = (await text(dir, ['diff', '--name-status', '-z', base, head]))
      .split('\0')
      .filter(Boolean)
      .reduce<Array<{ path: string; status: string }>>((acc, x, i, all) => {
        // Statut puis chemin ; un renommage (R100) a deux chemins.
        if (/^[A-Z]\d*$/.test(x) && i + 1 < all.length) acc.push({ status: x[0], path: all[i + (x[0] === 'R' || x[0] === 'C' ? 2 : 1)] });
        return acc;
      }, []);
    const patch = (await git(dir, ['diff', '--no-color', base, head], { maxBuffer: 64 * 1024 * 1024 })).toString('utf8');
    return { base, head, files, patch: patch.slice(0, MAX_PATCH), truncated: patch.length > MAX_PATCH };
  }
}
