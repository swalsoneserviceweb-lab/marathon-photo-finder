import * as faceapi from 'face-api.js'

let modelsReady = false
let loadingPromise

// Keep the existing database and key format so existing IndexedDB entries remain usable.
const DB_NAME = 'marathon-photo-finder-face-cache'
const DB_VERSION = 1
const STORE_NAME = 'descriptors'
const CACHE_PREFIX = 'face-descriptor-v2:'

let dbPromise

function openFaceCacheDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)

  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
      }

      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.onblocked = () => console.warn('Face cache database upgrade is blocked by another tab.')
    }).catch(error => {
      dbPromise = null
      console.warn('Could not open persistent face cache:', error)
      return null
    })
  }

  return dbPromise
}

function getAllCacheRecords(db) {
  return new Promise((resolve, reject) => {
    try {
      const request = db.transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME).getAll()
      request.onsuccess = () => resolve(request.result || [])
      request.onerror = () => reject(request.error)
    } catch (error) {
      reject(error)
    }
  })
}

function cacheKeyForEvent(eventId) {
  return `${CACHE_PREFIX}${eventId}:`
}

function getPhotoCacheKey(photo) {
  const stableId = photo.storage_path || photo.id
  if (!stableId) return null

  const eventId = photo.event_id || photo.eventId || 'default-event'
  const version = photo.updated_at || photo.updatedAt || photo.version || ''
  return `${CACHE_PREFIX}${eventId}:${stableId}:${version}`
}

async function readCachedDescriptors(key) {
  const db = await openFaceCacheDB()
  if (!db) return null

  return new Promise(resolve => {
    try {
      const request = db.transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME).get(key)

      request.onsuccess = () => {
        const record = request.result
        if (!record || !Array.isArray(record.descriptors)) return resolve(null)
        resolve(record.descriptors.map(values => new Float32Array(values)))
      }
      request.onerror = () => resolve(null)
    } catch (error) {
      console.warn('Could not read face descriptor cache:', error)
      resolve(null)
    }
  })
}

async function writeCachedDescriptors(key, descriptors) {
  const db = await openFaceCacheDB()
  if (!db) return false

  const record = {
    key,
    descriptors: descriptors.map(descriptor => Array.from(descriptor)),
    savedAt: Date.now()
  }

  return new Promise(resolve => {
    try {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve(true)
      transaction.onerror = () => resolve(false)
      transaction.onabort = () => resolve(false)
    } catch (error) {
      console.warn('Could not save face descriptor cache:', error)
      resolve(false)
    }
  })
}

/**
 * Return cache usage for one event, or all events when eventId is omitted.
 * estimatedBytes is an estimate based on the serialized IndexedDB records.
 */
export async function getFaceDescriptorCacheStats(eventId = null) {
  const db = await openFaceCacheDB()
  if (!db) return { available: false, count: 0, estimatedBytes: 0 }

  try {
    const records = await getAllCacheRecords(db)
    const filtered = eventId
      ? records.filter(record => typeof record.key === 'string' &&
          record.key.startsWith(cacheKeyForEvent(eventId)))
      : records

    const estimatedBytes = filtered.reduce((total, record) => {
      try {
        return total + new Blob([JSON.stringify(record)]).size
      } catch {
        return total
      }
    }, 0)

    return {
      available: true,
      count: filtered.length,
      estimatedBytes
    }
  } catch (error) {
    console.warn('Could not read face cache statistics:', error)
    return { available: false, count: 0, estimatedBytes: 0 }
  }
}

/**
 * Remove stale cache records for the supplied event only.
 * Call after the app has loaded the complete current photo list for that event.
 * If a photo has no stable id/path, pruning is skipped for safety.
 */
export async function pruneFaceDescriptorCache(photos, eventId) {
  if (!eventId || !Array.isArray(photos)) {
    return { available: false, deleted: 0, skipped: true }
  }

  const currentKeys = new Set()
  for (const photo of photos) {
    const key = getPhotoCacheKey(photo)
    if (!key) return { available: true, deleted: 0, skipped: true }
    currentKeys.add(key)
  }

  const db = await openFaceCacheDB()
  if (!db) return { available: false, deleted: 0, skipped: true }

  try {
    const records = await getAllCacheRecords(db)
    const staleKeys = records
      .filter(record =>
        typeof record.key === 'string' &&
        record.key.startsWith(cacheKeyForEvent(eventId)) &&
        !currentKeys.has(record.key)
      )
      .map(record => record.key)

    if (!staleKeys.length) return { available: true, deleted: 0, skipped: false }

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      staleKeys.forEach(key => store.delete(key))
      transaction.oncomplete = resolve
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })

    return { available: true, deleted: staleKeys.length, skipped: false }
  } catch (error) {
    console.warn('Could not prune deleted photo cache:', error)
    return { available: false, deleted: 0, skipped: true }
  }
}

/**
 * Clear one event's cache. Omit eventId to clear all local face descriptors.
 */
export async function clearFaceDescriptorCache(eventId = null) {
  const db = await openFaceCacheDB()
  if (!db) return false

  try {
    if (!eventId) {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite')
        transaction.objectStore(STORE_NAME).clear()
        transaction.oncomplete = resolve
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      return true
    }

    const records = await getAllCacheRecords(db)
    const keys = records
      .filter(record => typeof record.key === 'string' &&
        record.key.startsWith(cacheKeyForEvent(eventId)))
      .map(record => record.key)

    if (!keys.length) return true

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      keys.forEach(key => store.delete(key))
      transaction.oncomplete = resolve
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
    return true
  } catch (error) {
    console.warn('Could not clear face descriptor cache:', error)
    return false
  }
}

export async function loadFaceModels(onStatus = () => {}) {
  if (modelsReady) return

  if (!loadingPromise) {
    loadingPromise = (async () => {
      onStatus('Loading face detection models…')
      await faceapi.nets.tinyFaceDetector.loadFromUri(`${import.meta.env.BASE_URL}models`)
      await faceapi.nets.faceLandmark68Net.loadFromUri(`${import.meta.env.BASE_URL}models`)
      await faceapi.nets.faceRecognitionNet.loadFromUri(`${import.meta.env.BASE_URL}models`)
      modelsReady = true
    })().catch(error => {
      loadingPromise = null
      throw error
    })
  }

  await loadingPromise
}

async function detectImageFaces(image, inputSize, scoreThreshold) {
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold })
  return faceapi
    .detectAllFaces(image, options)
    .withFaceLandmarks()
    .withFaceDescriptors()
}

/**
 * Adaptive detection:
 * - Keep the proven 416/0.35 selfie and 608/0.20 race-photo settings as the
 *   first pass.
 * - If no face is found, retry at a larger input size and lower threshold.
 * This improves the chance of finding small/distant faces without making
 * every photo pay the cost of a second detector pass.
 */
async function descriptorsFromImage(imageUrl, isSelfie = false) {
  const img = await faceapi.fetchImage(imageUrl)

  const primary = await detectImageFaces(
    img,
    isSelfie ? 416 : 608,
    isSelfie ? 0.35 : 0.20
  )

  if (primary.length > 0) {
    return primary.map(item => item.descriptor)
  }

  const fallback = await detectImageFaces(
    img,
    isSelfie ? 608 : 768,
    isSelfie ? 0.20 : 0.15
  )

  return fallback.map(item => item.descriptor)
}

export async function getSelfieDescriptor(file) {
  const objectUrl = URL.createObjectURL(file)
  try {
    const descriptors = await descriptorsFromImage(objectUrl, true)
    if (descriptors.length !== 1) {
      throw new Error(
        descriptors.length === 0
          ? 'No face found. Please use a clear, front-facing selfie.'
          : 'More than one face found. Please upload a selfie with only you in it.'
      )
    }
    return descriptors[0]
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

async function getDescriptorsForPhoto(photo, cacheKey, getUrl) {
  if (cacheKey) {
    const cached = await readCachedDescriptors(cacheKey)
    if (cached !== null) return { descriptors: cached, fromCache: true }
  }

  const descriptors = await descriptorsFromImage(getUrl(photo), false)
  if (cacheKey) await writeCachedDescriptors(cacheKey, descriptors)
  return { descriptors, fromCache: false }
}

export async function findMatchingPhotos(
  selfieDescriptor,
  photos,
  getUrl,
  onProgress = () => {}
) {
  const matches = []
  const diagnostics = new Array(photos.length)
  let nextIndex = 0
  let checked = 0
  let cacheHits = 0

  // Process a small number of photos in parallel: faster on large events
  // without overwhelming mobile CPUs or network connections.
  const workerCount = Math.min(3, photos.length)
  async function worker() {
    while (true) {
      const index = nextIndex++
      if (index >= photos.length) return
      const photo = photos[index]
      const cacheKey = getPhotoCacheKey(photo)

      try {
        const { descriptors, fromCache } = await getDescriptorsForPhoto(photo, cacheKey, getUrl)
        if (fromCache) cacheHits += 1

        const distances = descriptors.map(descriptor =>
          faceapi.euclideanDistance(selfieDescriptor, descriptor)
        )
        const bestDistance = distances.length ? Math.min(...distances) : null

        diagnostics[index] = {
          photo: photo.caption || photo.storage_path,
          facesDetected: descriptors.length,
          bestDistance: bestDistance === null ? 'No face detected' : bestDistance.toFixed(4),
          result: bestDistance !== null && bestDistance <= 0.524 ? 'MATCH' : 'NOT MATCHED',
          source: fromCache ? 'IndexedDB cache' : 'analysed'
        }

        if (bestDistance !== null && bestDistance <= 0.524) {
          matches.push({ ...photo, matchDistance: bestDistance })
        }
      } catch (error) {
        diagnostics[index] = {
          photo: photo.caption || photo.storage_path,
          facesDetected: 'Error',
          bestDistance: '-',
          result: error.message || 'Could not read photo',
          source: 'error'
        }
        console.warn('Skipped unreadable photo:', photo.storage_path, error)
      }

      checked += 1
      onProgress({ checked, total: photos.length })
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  console.info(`Face search cache: ${cacheHits}/${photos.length} photos reused from IndexedDB.`)
  console.table(diagnostics)

  return matches.sort((a, b) => a.matchDistance - b.matchDistance)
}
