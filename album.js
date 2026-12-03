const gallery = document.querySelector('#photos');
const albumFeedback = document.querySelector('#album-feedback');
const upload = document.querySelector('#aporte');
const uploadToggle = document.querySelector('#abrir-aporte');
const uploadFeedback = document.querySelector('#aporte-feedback');
const picker = document.querySelector('#foto');
const dedicatoria = document.querySelector('#dedicatoria');
const submit = upload.querySelector('[type=submit]');
const viewer = document.querySelector('#viewer');
const viewerImage = document.querySelector('#full-photo');
const caption = document.querySelector('#photo-message');
const download = document.querySelector('#download-photo');
const remove = document.querySelector('#remove-photo');
const viewerFeedback = document.querySelector('#photo-feedback');

const keepsakes = [
  [3, 'Foto del álbum de la familia'], [1, 'Un encuentro familiar'],
  [12, 'Una foto en grupo'], [6, 'Una foto de cerca en familia'],
  [2, 'Recuerdo de infancia'], [9, 'Un abrazo en familia'],
  [11, 'Una foto de infancia'], [4, 'Dos personas posando juntas'],
  [5, 'Una foto familiar en casa'], [7, 'Un recuerdo de la niñez'],
  [8, 'Una foto junto al agua'], [10, 'Una reunión en familia'],
  [13, 'Un retrato de Kathleen']
].map(([id, alt]) => ({
  id: 'familiar-' + id,
  src: '/media/recuerdo-' + String(id).padStart(2, '0') + '.webp',
  alt,
  caption: '',
  mine: false
}));
const cards = new Map();
let selected;
let lastRevision = -1;
let uploadId;
let stream;
let retryTimer;
let refreshRequest;

function dynamicPhoto(photo) {
  return {...photo, src: '/api/fotos/' + photo.id, alt: 'Foto compartida en el álbum', shared: true};
}

function openPhoto(photo) {
  selected = photo;
  viewerImage.src = photo.src;
  viewerImage.alt = photo.alt;
  caption.textContent = photo.caption;
  caption.hidden = !photo.caption;
  download.href = photo.shared ? photo.src + '/descargar' : photo.src;
  download.download = photo.shared ? 'recuerdo-kathleen.jpg' : 'recuerdo-kathleen.webp';
  remove.hidden = !photo.mine;
  viewerFeedback.textContent = '';
  viewer.showModal();
}

function render(photos) {
  const nextIds = new Set(photos.map(photo => photo.id));
  for (const [id, card] of cards) {
    if (nextIds.has(id)) continue;
    if (selected?.id === id && viewer.open) viewer.close();
    card.remove();
    cards.delete(id);
  }
  let position = gallery.firstElementChild;
  for (const photo of photos) {
    let card = cards.get(photo.id);
    if (!card) {
      card = document.createElement('li');
      card.className = 'photo-card';
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', photo.caption ? 'Ampliar foto: ' + photo.caption : 'Ampliar: ' + photo.alt);
      button.addEventListener('click', () => openPhoto(photo));
      const image = new Image();
      image.loading = 'lazy';
      image.decoding = 'async';
      image.alt = photo.alt;
      image.src = photo.src;
      button.append(image);
      card.append(button);
      if (photo.caption) {
        const note = document.createElement('p');
        note.className = 'caption';
        note.textContent = photo.caption;
        card.append(note);
      }
      cards.set(photo.id, card);
    }
    if (card !== position) gallery.insertBefore(card, position);
    position = card.nextElementSibling;
  }
}

function acceptSnapshot(album) {
  if (album.revision < lastRevision) return;
  albumFeedback.textContent = '';
  if (album.revision === lastRevision) return;
  lastRevision = album.revision;
  render([...album.photos.map(dynamicPhoto), ...keepsakes]);
}

async function refreshAlbum() {
  if (refreshRequest) return refreshRequest;
  refreshRequest = (async () => {
    try {
      const response = await fetch('/api/fotos', {cache: 'no-store', signal: AbortSignal.timeout(9000)});
      if (!response.ok) throw new Error();
      acceptSnapshot(await response.json());
    } catch {
      albumFeedback.textContent = 'El álbum compartido no está disponible en este momento. Volveremos a intentar.';
    } finally {
      refreshRequest = null;
    }
  })();
  return refreshRequest;
}

function fallback() {
  if (retryTimer || document.hidden) return;
  retryTimer = setInterval(refreshAlbum, 4500);
}

function stopUpdates() {
  stream?.close();
  stream = null;
  clearInterval(retryTimer);
  retryTimer = null;
}

function startUpdates() {
  if (document.hidden || stream) return;
  void refreshAlbum();
  if (!window.EventSource) return fallback();
  fallback();
  stream = new EventSource('/api/fotos/eventos');
  stream.addEventListener('album', event => {
    acceptSnapshot(JSON.parse(event.data));
    clearInterval(retryTimer);
    retryTimer = null;
  });
  stream.addEventListener('error', fallback);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopUpdates();
  else startUpdates();
});
window.addEventListener('pagehide', stopUpdates);
window.addEventListener('pageshow', startUpdates);

function toggleUpload(open) {
  upload.hidden = !open;
  uploadToggle.setAttribute('aria-expanded', String(open));
  (open ? picker : uploadToggle).focus();
}
uploadToggle.addEventListener('click', () => toggleUpload(upload.hidden));
document.querySelector('#cerrar-aporte').addEventListener('click', () => toggleUpload(false));
picker.addEventListener('change', () => { uploadId = undefined; });
dedicatoria.addEventListener('input', () => { uploadId = undefined; });

async function preparePhoto(file) {
  if (file.size > 15_000_000) throw new Error('Elige una imagen de hasta 15 MB.');
  if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Elige una imagen JPG, PNG o WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    try {
      await image.decode();
    } catch {
      throw new Error('No pudimos abrir el archivo. Elige otra imagen.');
    }
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d', {alpha: false});
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.83, .73, .62]) {
      const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (data && data.length <= 1_000_000) return data;
    }
    throw new Error('La foto es demasiado grande. Elige otra imagen.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

upload.addEventListener('submit', async event => {
  event.preventDefault();
  const file = picker.files[0];
  if (!file || submit.disabled) return;
  submit.disabled = picker.disabled = dedicatoria.disabled = true;
  let sending = false;
  try {
    uploadFeedback.textContent = 'Preparando tu foto…';
    const foto = await preparePhoto(file);
    uploadId ??= crypto.randomUUID();
    uploadFeedback.textContent = 'Compartiendo tu foto…';
    sending = true;
    const response = await fetch('/api/fotos', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id: uploadId, foto, caption: dedicatoria.value.trim()}),
      signal: AbortSignal.timeout(22_000)
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      uploadFeedback.textContent = body.error || 'No se pudo compartir la foto. Intenta otra vez.';
      return;
    }
    upload.reset();
    uploadId = undefined;
    uploadFeedback.textContent = 'Tu foto ya está en el álbum.';
    void refreshAlbum();
  } catch (error) {
    uploadFeedback.textContent = sending ? 'No pudimos confirmar el envío. Puedes volver a intentar.' : error.message;
  } finally {
    submit.disabled = picker.disabled = dedicatoria.disabled = false;
  }
});

document.querySelector('#dismiss').addEventListener('click', () => viewer.close());
viewer.addEventListener('close', () => { selected = undefined; viewerImage.removeAttribute('src'); });
viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
remove.addEventListener('click', async () => {
  const photo = selected;
  if (!photo?.mine || remove.disabled || !confirm('¿Eliminar esta foto y su mensaje del álbum familiar?')) return;
  remove.disabled = true;
  try {
    const response = await fetch(photo.src, {method: 'DELETE', signal: AbortSignal.timeout(12_000)});
    if (!response.ok && response.status !== 404) throw new Error();
    if (selected === photo) viewer.close();
    void refreshAlbum();
  } catch {
    viewerFeedback.textContent = 'No pudimos eliminar la foto. Intenta otra vez.';
  } finally {
    remove.disabled = false;
  }
});

render(keepsakes);
startUpdates();
