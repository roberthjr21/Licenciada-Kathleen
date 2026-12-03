import {BlobPreconditionFailedError, del, get, put} from '@vercel/blob';

const conflict = error => error instanceof BlobPreconditionFailedError || /already exists/i.test(error.message);

export function privateAlbum(token, environment, blob = {get, put, del}) {
  const prefix = environment === 'production' ? 'licenciada-kathleen/homenaje/' : 'licenciada-kathleen/homenaje-preview/';
  const index = prefix + 'album.json';
  const options = {token, access: 'private'};
  const putOptions = {...options, addRandomSuffix: false, cacheControlMaxAge: 60};

  async function getState(etag) {
    const object = await blob.get(index, {...options, useCache: false, ifNoneMatch: etag});
    if (!object) return {state: {revision: 0, photos: {}, limits: {}}};
    if (object.statusCode === 304) return {etag};
    return {state: await new Response(object.stream).json(), etag: object.blob.etag};
  }

  async function update(edit) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const {state, etag} = await getState();
      const change = edit(state);
      if (!change.write) return change.result;
      try {
        await blob.put(index, JSON.stringify(state), {
          ...putOptions, contentType: 'application/json',
          ...(etag ? {allowOverwrite: true, ifMatch: etag} : {allowOverwrite: false})
        });
        return change.result;
      } catch (error) {
        if (!conflict(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, 30 + Math.random() * 65));
      }
    }
    throw new Error('Album index busy');
  }

  function present(record, owner) {
    return {id: record.id, caption: record.caption, createdAt: record.createdAt, mine: record.owner === owner};
  }

  return {
    async snapshot(owner, etag) {
      const current = await getState(etag);
      if (!current.state) return current;
      const {revision, photos} = current.state;
      return {
        etag: current.etag,
        data: {
          revision,
          photos: Object.values(photos).filter(photo => !photo.deleting)
            .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
            .map(photo => present(photo, owner))
        }
      };
    },

    async reserve(owner, id, now) {
      return update(state => {
        const photo = state.photos[id];
        if (photo) {
          return {result: photo.owner === owner && !photo.deleting ? {photo: present(photo, owner)} : {blocked: true}};
        }
        const windowStart = Math.floor(now / 600_000) * 600_000;
        for (const [key, record] of Object.entries(state.limits)) {
          if (record.windowStart < windowStart) delete state.limits[key];
        }
        const attempts = state.limits[owner]?.attempts ?? 0;
        if (attempts >= 8 || Object.keys(state.limits).length >= 180 && !state.limits[owner]) {
          return {result: {retryAfter: Math.ceil((windowStart + 600_000 - now) / 1000)}};
        }
        state.limits[owner] = {windowStart, attempts: attempts + 1};
        return {write: true, result: {}};
      });
    },

    async add(record, jpeg) {
      // Objects have unique keys. Only photos committed in the private index
      // can be retrieved even if a request ends after uploading the bytes.
      await blob.put(record.path, jpeg, {...putOptions, contentType: 'image/jpeg', allowOverwrite: false});
      const outcome = await update(state => {
        const existing = state.photos[record.id];
        if (existing) {
          const photo = existing.owner === record.owner && !existing.deleting ? present(existing, record.owner) : null;
          return {result: {photo, created: false}};
        }
        const photos = Object.values(state.photos).filter(photo => !photo.deleting);
        if (photos.length >= 160 || photos.filter(photo => photo.owner === record.owner).length >= 12) {
          return {result: {created: false}};
        }
        state.photos[record.id] = record;
        state.revision++;
        return {write: true, result: {photo: present(record, record.owner), created: true}};
      });
      if (!outcome.created) await blob.del(record.path, {token});
      return outcome;
    },

    async photo(id) {
      const {state} = await getState();
      const record = state.photos[id];
      if (!record || record.deleting) return null;
      return blob.get(record.path, options);
    },

    async remove(id, owner) {
      const record = await update(state => {
        const photo = state.photos[id];
        if (!photo || photo.owner !== owner) return {result: null};
        if (photo.deleting) return {result: photo};
        photo.deleting = true;
        state.revision++;
        return {write: true, result: photo};
      });
      if (!record) return false;
      await blob.del(record.path, {token});
      await update(state => {
        const candidate = state.photos[id];
        if (!candidate?.deleting || candidate.path !== record.path) return {};
        delete state.photos[id];
        return {write: true};
      });
      return true;
    },

    imagePath(id) {
      return prefix + 'fotos/' + id + '.jpg';
    }
  };
}
