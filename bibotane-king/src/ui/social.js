// Interface sociale BIBOTANE KING (profils, avatars, amis, demandes,
// messagerie, notifications, blocages). Données via les routes /api.

const API = window.BIBOTANE_API_BASE || 'https://vlo.kingom.ggff.net/api';
let token = null;

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[&<>"']/g, function (c) {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
  });
}

async function api(path, opts) {
  opts = opts || {};
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (opts.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = text; }
  if (!res.ok) throw new Error((json && json.error) || ('HTTP ' + res.status));
  return json;
}

function show(name) {
  const host = document.getElementById('view-social');
  if (!host) return;
  render(name).then(function (html) { host.innerHTML = html; }).catch(function (e) { host.innerHTML = '<p>Erreur : ' + esc(e.message) + '</p>'; });
}

// Identifiant de la conversation courante (#social/chat/<id>) depuis le hash.
function hashParam() {
  const parts = (location.hash || '').split('/');
  return parts[2] ? decodeURIComponent(parts[2]) : '';
}

async function render(name) {
  switch (name) {
    case 'home': return navHtml();
    case 'profile': return '<h2>Mon profil</h2>' + (await profileHtml());
    case 'edit': return '<h2>Modifier mon profil</h2>' + (await editProfileHtml());
    case 'avatars': return '<h2>Galerie d avatars</h2>' + (await avatarsHtml());
    case 'user': return '<h2>Profil</h2>' + (await userHtml(hashParam()));
    case 'friends': return '<h2>Amis</h2>' + (await friendsHtml());
    case 'requests': return '<h2>Demandes d amitie</h2>' + (await requestsHtml());
    case 'search': return '<h2>Recherche de joueurs</h2>' + (await searchHtml());
    case 'conversations': return '<h2>Conversations</h2>' + (await conversationsHtml());
    case 'chat': return '<h2>Conversation</h2>' + (await chatHtml(hashParam()));
    case 'notifications': return '<h2>Centre de notifications</h2>' + (await notificationsHtml());
    case 'blocks': return '<h2>Utilisateurs bloques</h2>' + (await blocksHtml());
    default: return navHtml();
  }
}

function loginFormHtml() {
  return '<form onsubmit="return false;"><input id="sa-user" placeholder="Pseudo" /><input id="sa-pass" type="password" placeholder="Mot de passe" /><button id="sa-login" onclick="window.login(document.getElementById(\'sa-user\').value, document.getElementById(\'sa-pass\').value)">Se connecter</button><button onclick="window.register(document.getElementById(\'sa-user\').value, document.getElementById(\'sa-pass\').value)">Créer un compte</button></form>';
}

function navHtml() {
  const items = [
    ['home', 'Accueil'],
    ['profile', 'Mon profil'],
    ['edit', 'Modifier mon profil'],
    ['avatars', 'Galerie d avatars'],
    ['friends', 'Amis'],
    ['requests', 'Demandes d amitie'],
    ['search', 'Recherche de joueurs'],
    ['conversations', 'Conversations'],
    ['notifications', 'Centre de notifications'],
    ['blocks', 'Utilisateurs bloques']
  ];
  return loginFormHtml() + '<p>Choisissez une section :</p><div id="social-nav">' + items.map(function (i) { return '<button data-screen="' + i[0] + '">' + i[1] + '</button>'; }).join('') + '</div>';
}

async function profileHtml() {
  try {
    const me = await api('/api/me');
    return '<h3>' + esc(me.displayName) + '</h3>' +
      '<p>Pseudo : ' + esc(me.username) + ' · Niveau : ' + me.level + ' · XP : ' + me.xp + '</p>' +
      '<p>Statistiques : ' + me.gamesPlayed + ' parties, ' + me.wins + ' victoires, ' + me.losses + ' defaites, taux ' + (Math.round(me.winRate * 100)) + '%</p>' +
      '<p>Meilleure serie : ' + me.bestWinStreak + ' · Bio : ' + esc(me.bio) + '</p>' +
      '<p>Avatar : ' + esc(me.avatar) + ' · Cadre : ' + esc(me.avatarFrame) + '</p>' +
      '<p>En ligne : ' + me.online + '</p>' +
      '<p>Historique des parties : ' + (me.history || []).slice(-10).map(function (h) { return (h && h.result === 'win' ? 'V' : 'D') + ' ' + ((h && h.xp) || 0) + 'XP'; }).join(' ') + '</p>' +
      '<ul>' + (me.badges || []).map(function (b) { return '<li>' + esc(b.name) + '</li>'; }).join('') + '</ul>' +
      '<button data-screen="edit">Modifier mon profil</button>' +
      '<a href="#social/user/' + esc(me.id) + '">Profil public</a>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function editProfileHtml() {
  try {
    const me = await api('/api/me');
    const owned = await api('/api/avatars/mine');
    return '<form onsubmit="return editSubmit(this)">' +
      '<label>Display name <input name="displayName" value="' + esc(me.displayName) + '" maxlength="32" /></label>' +
      '<label>Bio <textarea name="bio" maxlength="200">' + esc(me.bio) + '</textarea></label>' +
      '<label>Avatar ' + owned.avatars.map(function (a) { return '<option value="' + esc(a) + '"' + (a === me.avatar ? ' selected' : '') + '>' + esc(a) + '</option>'; }).join('') + '</label>' +
      '<label>Cadre ' + (me.ownedFrames || []).map(function (f) { return '<option value="' + esc(f) + '"' + (f === me.avatarFrame ? ' selected' : '') + '>' + esc(f) + '</option>'; }).join('') + '</label>' +
      '<button type="submit">Enregistrer</button></form>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function avatarsHtml() {
  try {
    const cat = await api('/api/avatars');
    const mine = await api('/api/avatars/mine');
    let html = '<h3>Galerie</h3><ul>';
    for (const a of cat.avatars) {
      if (mine.avatars.indexOf(a.id) >= 0) {
        html += '<li>' + esc(a.name) + ' (' + esc(a.kind) + ') — possédé <button data-act="selectAvatar" data-avatar="' + esc(a.id) + '">Sélectionner</button></li>';
      } else if (a.kind === 'premium') {
        html += '<li>' + esc(a.name) + ' (' + esc(a.kind) + ') — verrouillé (abonnement VIP requis)</li>';
      } else {
        html += '<li>' + esc(a.name) + ' (' + esc(a.kind) + ') — verrouillé (non possédé)</li>';
      }
    }
    html += '</ul>';
    // Cadres : catalogue public + possession.
    const frames = await api('/api/frames');
    let me = null;
    try { me = await api('/api/me'); } catch (e) {}
    const ownedFrames = (me && me.ownedFrames) || [];
    html += '<h3>Cadres</h3><ul>';
    for (const fr of frames.frames) {
      if (ownedFrames.indexOf(fr.id) >= 0) {
        html += '<li>' + esc(fr.id) + ' — possédé <button data-act="selectFrame" data-frame="' + esc(fr.id) + '">Sélectionner</button></li>';
      } else {
        html += '<li>' + esc(fr.id) + ' — non possédé</li>';
      }
    }
    html += '</ul>';
    return html;
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function userHtml(id) {
  if (!id) return '<p>Usage : #social/user/<id></p>';
  try {
    const u = await api('/api/users/' + id);
    return '<h3>' + esc(u.displayName || u.username) + '</h3>' +
      '<p>Pseudo : ' + esc(u.username) + ' · Niveau : ' + u.level + ' · XP : ' + u.xp + '</p>' +
      '<p>Victoires : ' + u.wins + ' / ' + u.gamesPlayed + ' parties</p>' +
      '<p>Badges : ' + (u.badges || []).map(function (b) { return esc(b.name); }).join(', ') + '</p>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function friendsHtml() {
  try {
    const f = await api('/api/friends');
    if (!f.friends.length) return '<p>Aucun ami pour le moment.</p>';
    let html = '<ul>';
    for (const x of f.friends) {
      let online = 'hors ligne';
      try { const p = await api('/api/users/' + x.id); online = p.online ? 'en ligne' : 'hors ligne'; } catch (e) {}
      html += '<li>' + esc(x.username) + ' (' + online + ') <button data-act="viewUser" data-user="' + esc(x.id) + '">Profil</button> <a href="#social/chat/' + esc(x.id) + '">Message</a> <button data-act="removeFriend" data-user="' + esc(x.id) + '">Retirer</button></li>';
    }
    return html + '</ul>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function requestsHtml() {
  try {
    const f = await api('/api/friends');
    let html = '';
    if (f.incoming.length) {
      html += '<h4>Demandes reçues</h4><ul>';
      for (const r of f.incoming) {
        html += '<li>' + esc(r.from) + ' <button data-act="accept" data-req="' + esc(r.id) + '">Accepter</button> <button data-act="decline" data-req="' + esc(r.id) + '">Refuser</button></li>';
      }
      html += '</ul>';
    }
    const sent = await api('/api/friends/sent');
    if (sent.requests.length) {
      html += '<h4>Demandes envoyées</h4><ul>';
      for (const r of sent.requests) {
        html += '<li>' + esc(r.to_id) + ' <button data-act="cancel" data-req="' + esc(r.id) + '">Annuler</button></li>';
      }
      html += '</ul>';
    }
    if (!html) return '<p>Aucune demande.</p>';
    return html;
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function searchHtml() {
  return '<form onsubmit="return false;"><input id="social-search-q" placeholder="Pseudo ou identifiant" /><button id="social-search-go">Rechercher</button></form><div id="social-search-out"></div>';
}

async function conversationsHtml() {
  try {
    const f = await api('/api/friends');
    if (!f.friends.length) return '<p>Aucun ami pour le moment.</p>';
    return '<ul>' + f.friends.map(function (x) { return '<li><a href="#social/chat/' + esc(x.id) + '">' + esc(x.username) + '</a></li>'; }).join('') + '</ul>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function chatHtml(id) {
  if (!id) return '<p>Usage : #social/chat/<id></p>';
  try {
    const msgs = await api('/api/chat/with/' + id + '?limit=50');
    let html = '<ul>';
    for (const m of msgs.messages) {
      html += '<li>' + esc(m.text) + ' <span>(' + esc((m.created_at || '').slice(0, 16)) + ')</span></li>';
    }
    html += '</ul>';
    return html + '<form onsubmit="return socialSend(this)"><input name="text" placeholder="Message" maxlength="500" /><button type="submit">Envoyer</button></form>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function notificationsHtml() {
  try {
    const list = await api('/api/notifications?unread=1');
    if (!list.notifications.length) return '<p>Aucune notification non lue.</p>';
    let html = '<ul>';
    for (const n of list.notifications) {
      html += '<li>' + esc(n.type) + ' : ' + esc(n.title) + ' <button data-act="read" data-notif="' + esc(n.id) + '">Lu</button> <button data-act="delNotif" data-notif="' + esc(n.id) + '">Supprimer</button></li>';
    }
    html += '</ul><button onclick="markAllRead()">Tout marquer lu</button>';
    return html;
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

async function blocksHtml() {
  try {
    const b = await api('/api/friends/blocks');
    if (!b.blocks.length) return '<p>Aucun utilisateur bloqué.</p>';
    let html = '<ul>';
    for (const id of b.blocks) {
      let pub = null;
      try { pub = await api('/api/users/' + id); } catch (e) {}
      html += '<li>' + esc(id) + (pub ? ' (' + esc(pub.displayName || pub.username) + ')' : '') + ' <button data-act="unblock" data-user="' + esc(id) + '">Débloquer</button></li>';
    }
    return html + '</ul>';
  } catch (e) { return '<p>Erreur : ' + esc(e.message) + '</p>'; }
}

// Handlers d'actions (attaches via window pour inline handlers).
window.socialRespond = async function (id, accept) {
  try {
    await api('/api/friends/respond', { method: 'POST', body: { requestId: id, accept: accept } });
    show('requests');
  } catch (e) { alert(e.message); }
};
window.socialCancel = async function (id) {
  try {
    await api('/api/friends/cancel', { method: 'POST', body: { requestId: id } });
    show('requests');
  } catch (e) { alert(e.message); }
};
window.socialRemoveFriend = async function (id) {
  try {
    await api('/api/friends/remove', { method: 'DELETE', body: { userId: id } });
    show('friends');
  } catch (e) { alert(e.message); }
};
window.socialUnblock = async function (id) {
  try {
    await api('/api/friends/unblock', { method: 'DELETE', body: { userId: id } });
    show('blocks');
  } catch (e) { alert(e.message); }
};
window.socialDeleteNotification = async function (id) {
  try {
    await api('/api/notifications/' + id, { method: 'DELETE' });
    show('notifications');
  } catch (e) { alert(e.message); }
};
window.markAllRead = async function () {
  try { await api('/api/notifications/read-all', { method: 'POST' }); show('notifications'); } catch (e) {}
};
window.editSubmit = async function (f) {
  const fd = new FormData(f);
  try {
    await api('/api/profile', { method: 'PUT', body: { displayName: fd.get('displayName'), bio: fd.get('bio'), avatar: fd.get('avatar'), avatarFrame: fd.get('avatarFrame') } });
    show('profile');
  } catch (e) { alert(e.message); return false; }
  return false;
};
window.socialSend = async function (f) {
  const fd = new FormData(f);
  const to = hashParam();
  if (!to) { alert('Usage : #social/chat/<id>'); return false; }
  try {
    await api('/api/chat/message', { method: 'POST', body: { to: to, text: fd.get('text') } });
    show('chat');
  } catch (e) { alert(e.message); return false; }
  return false;
};

// Login / register form.
window.login = async function (username, password) {
  try {
    const r = await api('/api/login', { method: 'POST', body: { username: username, password: password } });
    token = r.token;
    show('home');
  } catch (e) { alert(e.message); }
};
window.register = async function (username, password) {
  try {
    await api('/api/register', { method: 'POST', body: { username: username, password: password } });
    const r = await api('/api/login', { method: 'POST', body: { username: username, password: password } });
    token = r.token;
    show('home');
  } catch (e) { alert(e.message); }
};

// Event delegation for data-act buttons and data-screen links.
document.addEventListener('click', function (e) {
  const btn = e.target.closest('[data-screen], [data-act]');
  if (!btn) return;
  const act = btn.getAttribute('data-act');
  const id = btn.getAttribute('data-req') || btn.getAttribute('data-user') || btn.getAttribute('data-avatar') || btn.getAttribute('data-frame') || btn.getAttribute('data-notif');
  if (btn.hasAttribute('data-screen')) {
    e.preventDefault();
    show(btn.getAttribute('data-screen'));
  } else if (act === 'accept') { e.preventDefault(); window.socialRespond(id, true); }
  else if (act === 'decline') { e.preventDefault(); window.socialRespond(id, false); }
  else if (act === 'cancel') { e.preventDefault(); window.socialCancel(id); }
  else if (act === 'removeFriend') { e.preventDefault(); window.socialRemoveFriend(id); }
  else if (act === 'unblock') { e.preventDefault(); window.socialUnblock(id); }
  else if (act === 'delNotif') { e.preventDefault(); window.socialDeleteNotification(id); }
  else if (act === 'read') { e.preventDefault(); window.socialMarkRead(id); }
  else if (act === 'selectAvatar') { e.preventDefault(); window.selectAvatar(id); }
  else if (act === 'selectFrame') { e.preventDefault(); window.selectFrame(id); }
  else if (act === 'viewUser') { e.preventDefault(); location.hash = '#social/user/' + id; }
});

async function socialMarkRead(id) {
  try {
    await api('/api/notifications/' + id + '/read', { method: 'POST' });
    show('notifications');
  } catch (e) {}
}

window.selectAvatar = async function (id) {
  try {
    await api('/api/profile', { method: 'PUT', body: { avatar: id } });
    show('avatars');
  } catch (e) { alert(e.message); }
};
window.selectFrame = async function (id) {
  try {
    await api('/api/profile', { method: 'PUT', body: { avatarFrame: id } });
    show('avatars');
  } catch (e) { alert(e.message); }
};

window.addEventListener('DOMContentLoaded', function () {
  const host = document.getElementById('view-social');
  if (!host) return;
  host.innerHTML = '<h2>Social</h2>' + navHtml();
  const q = document.getElementById('social-search-q');
  if (q) q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); searchUsers(q.value.trim()); } });
});
// Suivi des liens de type #social/<section>/<id> (profil, conversation).
window.addEventListener('hashchange', function () {
  const m = /^#social\/([a-z]+)(?:\/([^\/]*))?$/.exec(location.hash || '');
  if (!m) return;
  show(m[1]);
});
async function searchUsers(q) {
  if (!q || q.length < 2) return;
  try {
    const r = await api('/api/users/search?q=' + encodeURIComponent(q));
    const out = document.getElementById('social-search-out');
    if (!out) return;
    if (!r.users.length) { out.innerHTML = '<p>Aucun résultat.</p>'; return; }
    out.innerHTML = '<ul>' + r.users.map(function (u) { return '<li><a href="#social/user/' + esc(u.id) + '">' + esc(u.username) + '</a></li>'; }).join('') + '</ul>';
  } catch (e) { const out = document.getElementById('social-search-out'); if (out) out.innerHTML = '<p>Erreur : ' + esc(e.message) + '</p>'; }
}
