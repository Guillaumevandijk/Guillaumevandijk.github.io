// Where songs come from.
//  local: server.py on this Mac (songs/<slug>/song.json, saves keep song.json.bak)
//  cloud: the website (guillaumevandijk.github.io/piano/) — Supabase table piano_songs + private bucket "piano",
//         readable only by the signed-in owner (the sheet music is copyrighted, so nothing is public).
// Add ?cloud to a localhost URL to try the cloud version on this Mac.

const SUPABASE_URL = 'https://wnifvpadsttgyxjellmx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_0TAlUKDZZkCMjYj4FxAV2w_cG3OjZEC'; // publishable (public) key, same as the website
const BUCKET = 'piano';

export const isCloud = location.hostname.endsWith('github.io') || new URLSearchParams(location.search).has('cloud');

const local = {
  kind: 'local',
  async ready() {},
  async listSongs() { return (await fetch('/api/songs')).json(); },
  async getSong(slug) { return (await fetch(`/songs/${slug}/song.json`)).json(); },
  async photoUrl(slug, src) { return `/songs/${slug}/${src}`; },
  async saveSong(slug, raw) {
    const res = await fetch(`/api/songs/${slug}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(raw) });
    const j = await res.json();
    return j.ok ? { ok: true, msg: 'Saved ✓ (old version kept as song.json.bak)' } : { ok: false, msg: 'Error: ' + j.error };
  },
  canSave() { return true; },
  async signOut() {},
};

let sb = null, user = null;
const owners = new Map(); // slug -> owner user id (own songs win over shared ones)
const urlCache = new Map();

async function client() {
  if (!sb) {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    sb = createClient(SUPABASE_URL, SUPABASE_KEY);
  }
  return sb;
}

// Shows the login box until the user is signed in (shares the website's session, so usually it's skipped).
function askLogin(sb) {
  return new Promise(resolve => {
    const box = document.getElementById('loginBox');
    const form = document.getElementById('loginForm');
    const err = document.getElementById('loginErr');
    box.hidden = false;
    form.onsubmit = async e => {
      e.preventDefault();
      err.textContent = '';
      const { data, error } = await sb.auth.signInWithPassword({
        email: form.email.value.trim(), password: form.password.value,
      });
      if (error) { err.textContent = error.message === 'Invalid login credentials' ? 'Wrong e-mail or password.' : error.message; return; }
      form.password.value = '';
      box.hidden = true;
      resolve(data.user);
    };
  });
}

const cloud = {
  kind: 'cloud',
  async ready() {
    const sb = await client();
    const { data } = await sb.auth.getSession();
    user = data.session?.user || await askLogin(sb);
  },
  async listSongs() {
    const { data, error } = await sb.from('piano_songs').select('slug, title, artist, user_id').order('title');
    if (error) throw error;
    owners.clear();
    for (const r of data) if (!owners.has(r.slug) || r.user_id === user.id) owners.set(r.slug, r.user_id);
    return [...owners].map(([slug, uid]) => {
      const r = data.find(x => x.slug === slug && x.user_id === uid);
      return { slug, title: r.title + (uid === user.id ? '' : ' (shared)'), artist: r.artist };
    });
  },
  canSave(slug) { return owners.get(slug) === user.id; },
  async getSong(slug) {
    const { data, error } = await sb.from('piano_songs').select('data').eq('slug', slug).eq('user_id', owners.get(slug)).single();
    if (error) throw error;
    return data.data;
  },
  async photoUrl(slug, src) {
    const path = `${owners.get(slug)}/${slug}/${src}`;
    const hit = urlCache.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) return '';
    urlCache.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60e3 });
    return data.signedUrl;
  },
  async saveSong(slug, raw) {
    if (!this.canSave(slug)) return { ok: false, msg: 'This song is shared with you: you can change it here, but not save it.' };
    const { error } = await sb.from('piano_songs')
      .update({ data: raw, title: raw.title || slug, artist: raw.artist || '' })
      .eq('slug', slug).eq('user_id', user.id);
    return error ? { ok: false, msg: 'Error: ' + error.message } : { ok: true, msg: 'Saved online ✓ (old version kept)' };
  },
  async signOut() {
    await sb.auth.signOut();
    location.reload();
  },
};

export const backend = isCloud ? cloud : local;
