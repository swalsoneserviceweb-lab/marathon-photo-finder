
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowRight, CalendarDays, Camera, CheckCircle2, Download, Images, LockKeyhole, LogOut,
  Menu, Search, ShieldCheck, Sparkles, Upload, X, HardDrive, FolderInput, CircleHelp, ChevronDown,
  Link2, Pause
} from 'lucide-react'
import JSZip from 'jszip'
import { isConfigured, supabase } from './supabase'
import { findMatchingPhotos, getSelfieDescriptor, loadFaceModels } from './faceSearch'

const dateLabel = value => value
  ? new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  : 'Date to be announced'

function App() {
  const [events, setEvents] = useState([])
  const [selectedEvent, setSelectedEvent] = useState('')
  const [photos, setPhotos] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [loadingPhotos, setLoadingPhotos] = useState(false)
  const [selfie, setSelfie] = useState(null)
  const [consent, setConsent] = useState(false)
  const [matches, setMatches] = useState([])
  const [searching, setSearching] = useState(false)
  const [progress, setProgress] = useState({ checked: 0, total: 0 })
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [adminOpen, setAdminOpen] = useState(false)
  const [session, setSession] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [adminMessage, setAdminMessage] = useState('')
  const [shareLinkMessage, setShareLinkMessage] = useState('')
  const [sharedEventSlug] = useState(() => new URLSearchParams(window.location.search).get('event'))
  const [newEvent, setNewEvent] = useState({ name: '', slug: '', event_date: '', location: '', description: '' })
  const [uploadFiles, setUploadFiles] = useState([])
  const [uploading, setUploading] = useState(false)
  const [driveFolderLink, setDriveFolderLink] = useState('')
  const [driveImporting, setDriveImporting] = useState(false)
  const [deletingAllPhotos, setDeletingAllPhotos] = useState(false)
  const [deletingEvent, setDeletingEvent] = useState(false)
  const [driveProgress, setDriveProgress] = useState({ imported: 0, skipped: 0 })
  const [driveCheckpoint, setDriveCheckpoint] = useState(null)
  const drivePauseRef = useRef(false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [downloadingMatches, setDownloadingMatches] = useState(false)
  const [photographers, setPhotographers] = useState([])
  const [newPhotographer, setNewPhotographer] = useState({ display_name: '', email: '', password: '' })
  const [photographerBusy, setPhotographerBusy] = useState(false)

  const event = useMemo(() => events.find(item => item.id === selectedEvent), [events, selectedEvent])

  useEffect(() => {
    if (!selectedEvent) { setDriveCheckpoint(null); return }
    try {
      const saved = JSON.parse(localStorage.getItem(`stridesnap-drive-import:${session?.user?.id || 'shared'}:${selectedEvent}`) || "null")
      setDriveCheckpoint(saved)
      if (saved?.folderUrl) setDriveFolderLink(saved.folderUrl)
      if (saved) setDriveProgress({ imported: saved.imported || 0, skipped: saved.skipped || 0 })
    } catch {
      setDriveCheckpoint(null)
    }
  }, [selectedEvent, session?.user?.id])

  useEffect(() => {
    if (!isConfigured) { setLoadingEvents(false); return }
    refreshEvents()
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (next?.user?.app_metadata?.role === 'photographer') refreshEvents()
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  async function refreshEvents() {
    setLoadingEvents(true)
    const { data: authData } = await supabase.auth.getUser()
    const role = authData.user?.app_metadata?.role
    let query = supabase.from('events').select('*').eq('is_published', true).order('event_date', { ascending: false })
    if (role === 'photographer') {
      const { data: access, error: accessError } = await supabase.from('photographer_event_access')
        .select('event_id').eq('photographer_id', authData.user.id)
      if (accessError) { setError(accessError.message); setLoadingEvents(false); return }
      const ids = (access || []).map(row => row.event_id)
      query = ids.length ? query.in('id', ids) : query.in('id', ['00000000-0000-0000-0000-000000000000'])
    }
    const { data, error: queryError } = await query
    if (queryError) setError(queryError.message)
    else {
      setEvents(data || [])

      // Customer share links must open only the event named in the URL.
      if (sharedEventSlug) {
        const linkedEvent = (data || []).find(item => item.slug === sharedEventSlug)
        if (linkedEvent) {
          setSelectedEvent(linkedEvent.id)
          setError('')
        } else {
          setSelectedEvent('')
          setError('This event link is invalid or the event is no longer published. Please contact the event organizer.')
        }
      } else if (data?.length && (!selectedEvent || (role === 'photographer' && !data.some(item => item.id === selectedEvent)))) {
        setSelectedEvent(data[0].id)
      } else if (role === 'photographer' && !data?.length) {
        setSelectedEvent('')
      }
    }
    setLoadingEvents(false)
  }

  useEffect(() => {
    if (!selectedEvent || !supabase) {
      setPhotos([])
      setLoadingPhotos(false)
      return
    }
    let active = true
    ;(async () => {
      setLoadingPhotos(true)
      setMatches([])
      const { data, error: queryError } = await supabase.from('photos')
        .select('id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at')
        .eq('event_id', selectedEvent).order('created_at', { ascending: false })
      if (!active) return
      if (queryError) setError(queryError.message)
      else setPhotos(data || [])
      setLoadingPhotos(false)
    })()
    return () => { active = false }
  }, [selectedEvent])

  function publicPhotoUrl(photo) {
    const projectUrl = import.meta.env.VITE_SUPABASE_URL
    if (photo.r2_object_key) return `${projectUrl}/functions/v1/r2-photo?key=${encodeURIComponent(photo.r2_object_key)}`
    return supabase.storage.from('race-photos').getPublicUrl(photo.storage_path).data.publicUrl
  }

  async function runSearch() {
    setError('')
    setMatches([])
    if (!selfie || !selectedEvent) return setError('Please choose an event and upload a selfie.')
    if (!consent) return setError('Please confirm that you are searching for your own photos.')
    if (!photos.length) return setError('There are no photos in this event yet.')
    setSearching(true)
    try {
      await loadFaceModels(setStatus)
      setStatus('Reading your selfie in this browser…')
      const descriptor = await getSelfieDescriptor(selfie)
      setStatus('Comparing against event photos…')
      const found = await findMatchingPhotos(descriptor, photos, publicPhotoUrl, setProgress)
      setMatches(found)
      setStatus(found.length ? `Found ${found.length} possible match(es).` : 'No likely matches found. Try a clearer selfie.')
    } catch (e) {
      setError(e.message || 'Face search failed. Please try again.')
    } finally {
      setSearching(false)
    }
  }

  function resetSearch() {
    setSelfie(null); setMatches([]); setConsent(false); setStatus(''); setError('')
    setProgress({ checked: 0, total: 0 })
  }

  async function downloadAllMatches() {
    if (!matches.length || downloadingMatches) return

    setDownloadingMatches(true)
    setError('')
    setStatus('Preparing ZIP download…')

    try {
      const zip = new JSZip()

      for (let i = 0; i < matches.length; i++) {
        const photo = matches[i]
        setStatus(`Downloading photo ${i + 1} of ${matches.length}…`)

        const response = await fetch(publicPhotoUrl(photo))
        if (!response.ok) {
          throw new Error(`Could not download photo: ${photo.caption || photo.id}`)
        }

        const blob = await response.blob()
        const extension = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
        const safeName = (photo.caption || 'race-photo')
          .replace(/\.[^/.]+$/, '')
          .replace(/[^a-z0-9_-]/gi, '-')
          .slice(0, 60)

        zip.file(
          `${String(i + 1).padStart(3, '0')}-${safeName}.${extension}`,
          blob
        )
      }

      setStatus('Creating ZIP file…')
      const zipBlob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(zipBlob)
      const link = document.createElement('a')
      link.href = url
      link.download = `stride-snap-matches-${new Date().toISOString().slice(0, 10)}.zip`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)

      setStatus(`Successfully downloaded ${matches.length} photos as ZIP.`)
    } catch (e) {
      setError(`Bulk download failed: ${e.message || 'Unknown error'}`)
    } finally {
      setDownloadingMatches(false)
    }
  }

  async function copyEventShareLink() {
    if (!event) return

    const url = new URL(window.location.href)
    url.searchParams.set('event', event.slug)
    url.hash = 'find'

    try {
      await navigator.clipboard.writeText(url.toString())
      setShareLinkMessage('Customer Share Link copied successfully!')
    } catch (e) {
      window.prompt('Copy this Customer Share Link:', url.toString())
      setShareLinkMessage('Please copy the link above.')
    }
  }

  async function signIn(eventObject) {
    eventObject.preventDefault()
    setAdminMessage('')
    const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
    setAdminMessage(authError ? authError.message : 'Signed in.')
  }

  async function signOut() {
    await supabase.auth.signOut()
    setPhotographers([])
    setAdminMessage('Signed out.')
  }

  async function loadPhotographers() {
    const { data, error: fnError } = await supabase.functions.invoke('manage-photographers', { body: { action: 'list' } })
    if (fnError || data?.error) {
      setAdminMessage(data?.error || fnError?.message || 'Could not load photographer accounts.')
      return
    }
    setPhotographers(data?.photographers || [])
  }

  async function createPhotographer(eventObject) {
    eventObject.preventDefault()
    if (!selectedEvent) return setAdminMessage('Photographer အတွက် Event တစ်ခုကို အရင်ရွေးပါ။')
    setPhotographerBusy(true)
    const { data, error: fnError } = await supabase.functions.invoke('manage-photographers', {
      body: { action: 'create', ...newPhotographer, event_id: selectedEvent }
    })
    setPhotographerBusy(false)
    if (fnError || data?.error) return setAdminMessage(data?.error || fnError?.message || 'Account creation failed.')
    setNewPhotographer({ display_name: '', email: '', password: '' })
    setAdminMessage('Photographer account created. Username is the email address you entered.')
    await loadPhotographers()
  }

  async function deletePhotographer(userId) {
    if (!window.confirm('ဒီ Photographer ရဲ့ Login အကောင့်ကို ပိတ်ပြီး ဖျက်မှာ သေချာပါသလား?')) return
    setPhotographerBusy(true)
    const { data, error: fnError } = await supabase.functions.invoke('manage-photographers', { body: { action: 'delete', user_id: userId } })
    setPhotographerBusy(false)
    if (fnError || data?.error) return setAdminMessage(data?.error || fnError?.message || 'Could not remove account.')
    setAdminMessage('Photographer account removed.')
    await loadPhotographers()
  }

  async function createEvent(eventObject) {
    eventObject.preventDefault()
    const payload = { ...newEvent, event_date: newEvent.event_date || null, is_published: true }
    const { error: insertError } = await supabase.from('events').insert(payload)
    if (insertError) setAdminMessage(insertError.message)
    else {
      setAdminMessage('Event created and published.')
      setNewEvent({ name: '', slug: '', event_date: '', location: '', description: '' })
      await refreshEvents()
    }
  }

  async function uploadPhotos() {
    if (!event || !uploadFiles.length || uploading) return
    setUploading(true)
    setAdminMessage('ဓာတ်ပုံများကို Cloudflare R2 သို့ တင်နေပါတယ်…')
    let uploaded = 0
    let failedFile = ''
    let failureMessage = ''

    try {
      for (const file of uploadFiles) {
        failedFile = file.name
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
          failureMessage = 'ဒီဖိုင်အမျိုးအစားကို လက်မခံပါ။ JPEG, PNG သို့မဟုတ် WebP ကိုသာ တင်နိုင်ပါတယ်။'
          break
        }
        if (file.size > 12 * 1024 * 1024) {
          failureMessage = 'ဖိုင်အရွယ်အစား 12 MB ထက်ကျော်နေပါတယ်။'
          break
        }

        const form = new FormData()
        form.append('event_id', event.id)
        form.append('file', file)
        const { data: uploadData, error: uploadError } = await supabase.functions.invoke('r2-upload', { body: form })
        if (uploadError || uploadData?.error) {
          failureMessage = uploadData?.error || uploadError?.message || 'R2 upload failed.'
          break
        }
        uploaded += 1
      }
    } catch (e) {
      failureMessage = e?.message || 'မသိရှိရသေးသော Upload Error ဖြစ်ပွားပါတယ်။'
    } finally {
      setUploading(false)
    }

    setUploadFiles([])
    const { data, error: refreshError } = await supabase.from('photos')
      .select('id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at')
      .eq('event_id', event.id).order('created_at', { ascending: false })
    if (!refreshError) setPhotos(data || [])

    if (failureMessage) {
      const prefix = uploaded ? `${uploaded} ပုံ အောင်မြင်ပြီး၊ ` : ''
      setAdminMessage(`${prefix}${failedFile} — ${failureMessage}`)
    } else if (refreshError) {
      setAdminMessage(`${uploaded} ပုံ တင်ပြီးပါပြီ၊ သို့သော် Photo List ပြန်ဖတ်ရာတွင် Error: ${refreshError.message}`)
    } else {
      setAdminMessage(`${uploaded} photo(s) uploaded successfully to Cloudflare R2.`)
    }
  }

  async function importDriveFolder() {
    if (driveImporting) return
    if (!selectedEvent) { setAdminMessage('ကျေးဇူးပြု၍ Assigned event ကို အရင်ရွေးပါ။'); return }
    if (!driveFolderLink.trim()) { setAdminMessage('Google Drive Folder Link ကို အရင်ထည့်ပါ။'); return }
    const importEvent = events.find(item => item.id === selectedEvent)
    if (!importEvent) { setAdminMessage('ရွေးထားသော Event ကို မတွေ့သေးပါ။ ခဏစောင့်ပြီး Event ကို ပြန်ရွေးပါ။'); await refreshEvents(); return }
    const storageKey = `stridesnap-drive-import:${session?.user?.id || 'shared'}:${importEvent.id}`
    let checkpoint = null
    try { checkpoint = JSON.parse(localStorage.getItem(storageKey) || "null") } catch { checkpoint = null }
    const sameFolder = checkpoint?.folderUrl === driveFolderLink.trim()
    let pageToken = sameFolder ? checkpoint.pageToken || null : null
    let imported = sameFolder ? Number(checkpoint.imported || 0) : 0
    let skipped = sameFolder ? Number(checkpoint.skipped || 0) : 0
    let batches = sameFolder ? Number(checkpoint.batches || 0) : 0

    if (sameFolder && checkpoint.completed) {
      localStorage.removeItem(storageKey)
      checkpoint = null
      pageToken = null
      imported = 0
      skipped = 0
      batches = 0
    }

    drivePauseRef.current = false
    setDriveImporting(true)
    setAdminMessage(pageToken ? 'Resuming Google Drive import…' : 'Connecting to Google Drive…')
    setDriveProgress({ imported, skipped })
    try {
      do {
        const { data, error: importError } = await supabase.functions.invoke('drive-import', {
          body: { event_id: importEvent.id, folder_url: driveFolderLink.trim(), page_token: pageToken }
        })
        if (importError) throw new Error(importError.message || 'Drive import failed.')
        if (data?.error) throw new Error(data.error)
        imported += Number(data?.imported || 0)
        skipped += Number(data?.skipped || 0)
        batches += 1
        pageToken = data?.next_page_token || null
        const nextCheckpoint = {
          folderUrl: driveFolderLink.trim(), pageToken, imported, skipped, batches,
          completed: !pageToken, updatedAt: new Date().toISOString()
        }
        if (pageToken) localStorage.setItem(storageKey, JSON.stringify(nextCheckpoint))
        else localStorage.removeItem(storageKey)
        setDriveCheckpoint(pageToken ? nextCheckpoint : null)
        setDriveProgress({ imported, skipped })
        if (drivePauseRef.current && pageToken) break
        setAdminMessage(`Google Drive import… Batch ${batches}: ${imported} added, ${skipped} skipped. Progress is saved after each batch.`)
      } while (pageToken)

      if (pageToken) {
        setAdminMessage(`Import paused safely after batch ${batches}: ${imported} added, ${skipped} skipped. Press Resume Drive Import to continue.`)
      } else {
        setAdminMessage(`Google Drive import complete: ${imported} photo(s) added, ${skipped} skipped across ${batches} batches.`)
        const { data } = await supabase.from('photos').select('id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at')
          .eq('event_id', importEvent.id).order('created_at', { ascending: false })
        setPhotos(data || [])
        setDriveCheckpoint(null)
      }
    } catch (e) {
      const saved = {
        folderUrl: driveFolderLink.trim(), pageToken, imported, skipped, batches,
        completed: false, updatedAt: new Date().toISOString()
      }
      localStorage.setItem(storageKey, JSON.stringify(saved))
      setDriveCheckpoint(saved)
      setDriveProgress({ imported, skipped })
      setAdminMessage(`Drive import paused after ${imported} added and ${skipped} skipped. Press “Resume Drive Import” to continue. ${e.message || ''}`)
    } finally {
      setDriveImporting(false)
    }
  }

  function pauseDriveImport() {
    drivePauseRef.current = true
    setAdminMessage('Pause requested. The current batch will finish, then progress will be saved.')
  }

  function clearDriveCheckpoint() {
    if (!event) return
    if (!window.confirm('Saved Google Drive import progress ကို ဖျက်ပြီး အစမှ ပြန်စမလား?')) return
    localStorage.removeItem(`stridesnap-drive-import:${session?.user?.id || 'shared'}:${event.id}`)
    setDriveCheckpoint(null)
    setDriveProgress({ imported: 0, skipped: 0 })
    setAdminMessage('Saved import progress cleared. The next import will start from the beginning; already imported photos will be skipped automatically.')
  }

  async function deletePhoto(photo) {
    if (!confirm('Delete this photo permanently?')) return
    const { data, error: deleteError } = await supabase.functions.invoke('r2-delete', { body: { photo_ids: [photo.id] } })
    if (deleteError || data?.error) return setAdminMessage(data?.error || deleteError?.message || 'Photo delete failed.')
    {
      setPhotos(list => list.filter(item => item.id !== photo.id))
      setAdminMessage('Photo deleted.')
    }
  }

  async function deleteAllEventPhotos() {
    if (!event || deletingAllPhotos) return
    const confirmation = window.prompt(
      `ဒီ Event ထဲက ဓာတ်ပုံအားလုံးကို အပြီးဖျက်ရန် Event အမည်ကို အတိအကျ ရိုက်ထည့်ပါ:\n${event.name}`
    )
    if (confirmation !== event.name) {
      if (confirmation !== null) setAdminMessage('Event အမည် မကိုက်ညီပါ။ ဖျက်ခြင်းကို ပယ်ဖျက်လိုက်ပါတယ်။')
      return
    }
    if (!window.confirm(`“${event.name}” ထဲက ဓာတ်ပုံအားလုံးကို အပြီးဖျက်မှာ သေချာပါသလား။ Event ကိုတော့ မဖျက်ပါဘူး။`)) return

    setDeletingAllPhotos(true)
    setAdminMessage('ဓာတ်ပုံများကို ဖျက်နေပါတယ်…')
    let deleted = 0
    try {
      while (true) {
        // Always fetch the first page because each successful batch is removed.
        const { data: batch, error: listError } = await supabase.from('photos')
          .select('id,storage_path').eq('event_id', event.id).limit(100)
        if (listError) throw listError
        if (!batch?.length) break

        const ids = batch.map(photo => photo.id)
        const { data: deleteData, error: deleteError } = await supabase.functions.invoke('r2-delete', { body: { photo_ids: ids } })
        if (deleteError || deleteData?.error) throw new Error(deleteData?.error || deleteError?.message || 'R2 delete failed.')

        deleted += batch.length
        setAdminMessage(`ဖျက်ပြီး: ${deleted} ပုံ…`)
      }

      setPhotos([])
      setMatches([])
      setAdminMessage(`${event.name} ထဲက ဓာတ်ပုံ ${deleted} ပုံကို ဖျက်ပြီးပါပြီ။ Event ကို မဖျက်ထားပါ။`)
    } catch (e) {
      setAdminMessage(`ဖျက်ခြင်း ရပ်သွားပါတယ်။ ${deleted} ပုံ ဖျက်ပြီးပါပြီ။ ကျန်တာတွေကို ပြန်စစ်ပါ။ ${e.message || ''}`)
      const { data } = await supabase.from('photos')
        .select('id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at')
        .eq('event_id', event.id).order('created_at', { ascending: false })
      setPhotos(data || [])
    } finally {
      setDeletingAllPhotos(false)
    }
  }

  async function deleteSelectedEvent() {
    if (!event || deletingEvent || uploading || driveImporting || deletingAllPhotos) return
    const confirmation = window.prompt(
      `ဒီ Event နဲ့ ဓာတ်ပုံအားလုံးကို အပြီးဖျက်ရန် Event အမည်ကို အတိအကျ ရိုက်ထည့်ပါ:\n${event.name}`
    )
    if (confirmation !== event.name) {
      if (confirmation !== null) setAdminMessage('Event အမည် မကိုက်ညီပါ။ ဖျက်ခြင်းကို ပယ်ဖျက်လိုက်ပါတယ်။')
      return
    }
    if (!window.confirm(`“${event.name}” Event၊ ဓာတ်ပုံဖိုင်များနှင့် မှတ်တမ်းများအားလုံးကို အပြီးဖျက်မှာ သေချာပါသလား။ ဒီလုပ်ဆောင်ချက်ကို ပြန်ပြင်လို့မရပါ။`)) return

    setDeletingEvent(true)
    setAdminMessage('Event နှင့် ဓာတ်ပုံများကို ဖျက်နေပါတယ်…')
    try {
      // Remove all storage objects in batches before deleting their database records.
      while (true) {
        const { data: batch, error: listError } = await supabase.from('photos')
          .select('id,storage_path').eq('event_id', event.id).limit(100)
        if (listError) throw listError
        if (!batch?.length) break

        const ids = batch.map(photo => photo.id)
        const { data: deleteData, error: deleteError } = await supabase.functions.invoke('r2-delete', { body: { photo_ids: ids } })
        if (deleteError || deleteData?.error) throw new Error(deleteData?.error || deleteError?.message || 'R2 delete failed.')
        setAdminMessage(`ဓာတ်ပုံ ${batch.length} ပုံစီ ဖျက်ပြီးပါပြီ…`)
      }

      const { error: eventError } = await supabase.from('events').delete().eq('id', event.id)
      if (eventError) throw eventError

      const deletedName = event.name
      setPhotos([])
      setMatches([])
      setSelectedEvent('')
      setDriveFolderLink('')
      setUploadFiles([])
      setShareLinkMessage('')
      setAdminMessage(`${deletedName} Event နှင့် သက်ဆိုင်သော ဓာတ်ပုံ/မှတ်တမ်းများကို ဖျက်ပြီးပါပြီ။`)
      await refreshEvents()
    } catch (e) {
      setAdminMessage(`ဖျက်ခြင်း မပြီးဆုံးပါ။ Event ကို မဖျက်ရသေးပါ (သို့မဟုတ် ဓာတ်ပုံအချို့ ဖျက်ပြီးသား ဖြစ်နိုင်ပါတယ်)။ အသေးစိတ်: ${e.message || 'Unknown error'}`)
      const { data } = await supabase.from('photos')
        .select('id,event_id,storage_path,r2_object_key,mime_type,file_size,caption,created_at')
        .eq('event_id', event.id).order('created_at', { ascending: false })
      setPhotos(data || [])
    } finally {
      setDeletingEvent(false)
    }
  }

  const isAdmin = session?.user?.app_metadata?.role === 'admin'
  const isPhotographer = session?.user?.app_metadata?.role === 'photographer'

  useEffect(() => {
    if (isAdmin && adminOpen) loadPhotographers()
  }, [isAdmin, adminOpen])

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={resetSearch}>
          <span className="brand-mark"><Activity size={21}/></span>
          <span>stride<span className="brand-accent">snap</span><small>MARATHON PHOTO FINDER</small></span>
        </a>
        <nav className={mobileMenu ? 'nav-links open' : 'nav-links'}>
          <a href="#find" onClick={() => setMobileMenu(false)}>Find my photos</a>
          <a href="#how" onClick={() => setMobileMenu(false)}>How it works</a>
          <button className="nav-admin" onClick={() => { setAdminOpen(true); setMobileMenu(false) }}>
            <LockKeyhole size={15}/> Admin
          </button>
        </nav>
        <button className="mobile-toggle" onClick={() => setMobileMenu(v => !v)} aria-label="Toggle menu">
          {mobileMenu ? <X/> : <Menu/>}
        </button>
      </header>

      <main>
        <section className="hero">
          <div className="hero-glow glow-one"/><div className="hero-glow glow-two"/>
          <div className="hero-content">
            <div className="eyebrow"><span className="live-dot"/> YOUR RACE. YOUR MOMENT. YOUR PHOTOS.</div>
            <h1>Every stride has<br/><em>a story.</em></h1>
            <p className="hero-copy">Find the moments you ran for. Upload a selfie and discover your race-day photos in seconds.</p>
            <a className="primary-button hero-button" href="#find">Find my photos <ArrowRight size={18}/></a>
            <div className="hero-proof"><ShieldCheck size={16}/> Your selfie is processed on this device</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="photo-stack stack-back"><div className="runner-silhouette">RUN</div></div>
            <div className="photo-stack stack-front">
              <div className="photo-label"><span>RACE DAY</span><b>01 / FINISH LINE</b></div>
              <div className="sun-disc"/>
              <div className="runner runner-a"/><div className="runner runner-b"/>
              <div className="road-lines"/>
            </div>
            <div className="floating-tag"><Sparkles size={15}/> YOUR MOMENT, FOUND</div>
            <div className="floating-number"><b>ALL EVENTS</b><span>EVERY MOMENT · ONE PLACE</span></div>
          </div>
        </section>

        <section className="search-section section-wrap" id="find">
          <div className="section-heading">
            <div><div className="eyebrow dark-eyebrow">THE FINISH LINE IS JUST THE BEGINNING</div><h2>Find your <em>race photos.</em></h2></div>
            <p>One selfie. One event. All the moments that matter.</p>
          </div>

          {!isConfigured ? <div className="setup-notice"><CircleHelp/><div><b>Connect your Supabase project to go live.</b><span>Follow SETUP.md in the project folder, then add your project URL and anon key to the .env file.</span></div></div> : null}
          {error && <div className="alert error-alert">{error}</div>}

          <div className="finder-grid">
            <div className="finder-card event-card">
              <div className="card-topline"><span className="step-number">01</span><span className="step-caption">SELECT YOUR EVENT</span></div>
              <label className="field-label" htmlFor="event-select">Which race did you run?</label>
              <div className="select-wrap">
                <select id="event-select" value={selectedEvent} disabled={Boolean(sharedEventSlug)} onChange={e => { setSelectedEvent(e.target.value); resetSearch() }}>
                  <option value="">Choose a marathon event</option>
                  {events.map(item => <option key={item.id} value={item.id}>{item.name} — {dateLabel(item.event_date)}</option>)}
                </select><ChevronDown size={18}/>
              </div>
              {sharedEventSlug && event && <div className="shared-event-notice"><ShieldCheck size={17}/><span>Event link confirmed. You are searching photos from <b>{event.name}</b>. The event selection is locked for this link.</span></div>}
              {event ? <div className="event-info">
                <div className="event-icon"><CalendarDays/></div>
                <div><b>{event.name}</b><span>{dateLabel(event.event_date)}{event.location ? ` · ${event.location}` : ''}</span></div>
              </div> : <div className="empty-event"><Images size={22}/><span>{loadingEvents ? 'Loading events…' : 'Choose an event to get started.'}</span></div>}
              <div className="photo-count"><Images size={15}/>{loadingPhotos ? 'Loading photos…' : `${photos.length} event photos available`}</div>
            </div>

            <div className="finder-card selfie-card">
              <div className="card-topline"><span className="step-number">02</span><span className="step-caption">UPLOAD A SELFIE</span></div>
              <label className="field-label">Use a clear photo of yourself</label>
              <label className={`upload-zone ${selfie ? 'has-file' : ''}`}>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { setSelfie(e.target.files?.[0] || null); setMatches([]); setError('') }}/>
                {selfie ? <><img className="selfie-preview" src={URL.createObjectURL(selfie)} alt="Selfie preview"/><span className="upload-text"><b>{selfie.name}</b><small>Click to change photo</small></span></> :
                  <><span className="upload-icon"><Camera size={23}/></span><b>Drop your selfie here</b><span>or <u>browse files</u></span><small>JPG, PNG or WEBP · max recommended 8 MB</small></>}
              </label>
              <label className="consent-row"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/><span>I confirm this is my photo (or I have permission) and I agree to use it only to find my own photos in this event.</span></label>
              <button className="primary-button search-button" disabled={searching || !selfie || !selectedEvent || !consent || !isConfigured} onClick={runSearch}>
                {searching ? <><span className="spinner"/> Searching…</> : <><Search size={18}/> Find my photos</>}
              </button>
              {searching && <div className="progress-wrap"><div className="progress-copy"><span>{status}</span><b>{progress.total ? Math.round(progress.checked / progress.total * 100) : 0}%</b></div><div className="progress-track"><span style={{width: `${progress.total ? progress.checked / progress.total * 100 : 0}%`}}/></div></div>}
              {!searching && status && <p className="status-line">{status}</p>}
            </div>
          </div>

          {matches.length > 0 && <section className="results-section">
            <div className="results-heading">
              <div>
                <div className="eyebrow dark-eyebrow">YOUR RACE-DAY MEMORIES</div>
                <h3>We found <em>{matches.length} possible match{matches.length === 1 ? '' : 'es'}.</em></h3>
              </div>
              <div className="results-actions">
                <button
                  className="primary-button"
                  onClick={downloadAllMatches}
                  disabled={downloadingMatches}
                >
                  <Download size={17}/>
                  {downloadingMatches ? 'Preparing ZIP…' : `Download all (${matches.length})`}
                </button>
                <button className="text-button" onClick={resetSearch}>New search <X size={15}/></button>
              </div>
            </div>
            <div className="photo-grid">{matches.map(photo => <article className="result-photo" key={photo.id}>
              <img src={publicPhotoUrl(photo)} alt={photo.caption || 'Marathon race photo'} loading="lazy"/>
              <div className="result-meta"><span>{photo.caption || 'Race moment'}</span><a href={publicPhotoUrl(photo)} download target="_blank" rel="noreferrer"><Download size={16}/> Download</a></div>
            </article>)}</div>
            <p className="match-note">Matches are suggestions, not guaranteed identification. Please check each image before downloading.</p>
          </section>}
          {!matches.length && !searching && status && status.startsWith('No likely') && <div className="no-results"><Search size={25}/><b>No likely matches this time</b><span>Try a front-facing selfie with good lighting, or check that you selected the correct event.</span></div>}
        </section>

        <section className="how-section" id="how">
          <div className="section-wrap">
            <div className="center-heading"><div className="eyebrow">THREE STEPS TO YOUR MEMORIES</div><h2>Your race. <em>Rediscovered.</em></h2></div>
            <div className="how-grid">
              <div className="how-card"><span className="how-num">01</span><div className="how-icon"><CalendarDays/></div><h3>Choose your race</h3><p>Select the marathon event you took part in from our event collection.</p></div>
              <div className="how-card"><span className="how-num">02</span><div className="how-icon"><Camera/></div><h3>Upload a selfie</h3><p>Use a clear, front-facing photo. Face matching runs locally in your browser.</p></div>
              <div className="how-card"><span className="how-num">03</span><div className="how-icon"><Images/></div><h3>Relive the moment</h3><p>Browse possible matches, preview your photos and download your favourites.</p></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer"><div className="brand footer-brand"><span className="brand-mark"><Activity size={19}/></span><span>stride<span className="brand-accent">snap</span><small>MARATHON PHOTO FINDER</small></span></div><span>Made for the miles that matter.</span><span className="footer-privacy"><ShieldCheck size={15}/> Selfie processed on-device</span></footer>

      {adminOpen && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setAdminOpen(false) }}>
        <div className="admin-modal">
          <div className="modal-header"><div><div className="eyebrow dark-eyebrow">EVENT MANAGEMENT</div><h2>Admin <em>studio.</em></h2></div><button className="icon-button" onClick={() => setAdminOpen(false)}><X/></button></div>
          {!isConfigured ? <div className="alert">Configure Supabase first. See SETUP.md.</div> : (!isAdmin && !isPhotographer) ? <form className="admin-login" onSubmit={signIn}>
            <p>Sign in with your Admin or Photographer account. Photographer accounts can only upload to assigned events.</p>
            <label>Username / Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required/></label>
            <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required/></label>
            <button className="primary-button" type="submit">Sign in <ArrowRight size={17}/></button>
            {adminMessage && <p className="admin-message">{adminMessage}</p>}
          </form> : isPhotographer ? <div className="admin-content">
            <div className="admin-welcome"><span><CheckCircle2 size={17}/> Photographer Upload Portal</span><button className="text-button" onClick={signOut}><LogOut size={15}/> Sign out</button></div>
            <div className="admin-form upload-admin">
              <h3><HardDrive size={18}/> Upload photos from Google Drive</h3>
              <p className="admin-hint">သင့်အတွက် ခွင့်ပြုထားသော Event များကိုသာ ရွေးချယ်နိုင်ပါတယ်။ ဓာတ်ပုံတင်ခြင်းသာ လုပ်နိုင်ပြီး Event/Photo ဖျက်ခွင့် မရှိပါ။</p>
              <label>Assigned event
                <select value={selectedEvent} onChange={e => { setSelectedEvent(e.target.value); setDriveCheckpoint(null); setDriveProgress({ imported: 0, skipped: 0 }) }}>
                  <option value="">Choose assigned event</option>
                  {events.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <div className="drive-import-box">
                <h4><HardDrive size={17}/> Google Drive Folder Import</h4>
                <p>သင့် Google Drive Folder ကို Service Account email နဲ့ Viewer အဖြစ် Share လုပ်ထားပါ။</p>
                <label className="drive-link-label">Google Drive folder link
                  <input type="url" value={driveFolderLink} onChange={e => setDriveFolderLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…"/>
                </label>
                <button type="button" className="secondary-button" disabled={!selectedEvent || !driveFolderLink.trim() || driveImporting} onClick={importDriveFolder}>
                  {driveImporting ? <><span className="spinner dark-spinner"/> Importing…</> : <><FolderInput size={17}/> {driveCheckpoint?.folderUrl === driveFolderLink.trim() && (driveCheckpoint?.pageToken || Number(driveCheckpoint?.imported || 0) > 0 || Number(driveCheckpoint?.batches || 0) > 0) ? 'Resume Drive Import' : 'Import photos from Drive'}</>}
                </button>
                {driveImporting && <button type="button" className="drive-pause-button" onClick={pauseDriveImport}><Pause size={17}/> Pause after this batch</button>}
                {(driveImporting || driveCheckpoint) && <div className="drive-status-row">
                  <div className="drive-progress-badge" role="status"><CheckCircle2 size={17}/><span><strong>Imported: {driveProgress.imported} · Skipped: {driveProgress.skipped}</strong>{driveCheckpoint && <small>Progress saved — safe to resume later</small>}</span></div>
                  {driveCheckpoint && <button type="button" className="drive-clear-button" disabled={driveImporting} onClick={clearDriveCheckpoint}><X size={16}/> Clear saved progress</button>}
                </div>}
                <small>ဓာတ်ပုံများကို ၁၀ ပုံစီ တင်ပါမယ်။ Progress ကို အလိုအလျောက် သိမ်းထားပြီး နောက်မှ ဆက်လုပ်နိုင်ပါတယ်။</small>
              </div>
              {adminMessage && <p className="admin-message">{adminMessage}</p>}
            </div>
          </div> : <div className="admin-content">
            <div className="admin-welcome"><span><CheckCircle2 size={17}/> Signed in as admin</span><button className="text-button" onClick={signOut}><LogOut size={15}/> Sign out</button></div>
            <div className="admin-form photographer-manager">
              <h3><Camera size={18}/> Photographer Accounts</h3>
              <p className="admin-hint">ဓာတ်ပုံဆရာတစ်ယောက်ချင်းစီအတွက် ကိုယ်ပိုင် Login ဖန်တီးပါ။ အကောင့်တစ်ခုစီကို လက်ရှိရွေးထားတဲ့ Event တစ်ခုနဲ့ ချိတ်ဆက်ပေးပါမယ်။</p>
              <form onSubmit={createPhotographer}>
                <label>Photographer name<input value={newPhotographer.display_name} onChange={e => setNewPhotographer(v => ({...v, display_name:e.target.value}))} placeholder="e.g. Photographer 1" required/></label>
                <label>Username / Email<input type="email" value={newPhotographer.email} onChange={e => setNewPhotographer(v => ({...v, email:e.target.value}))} placeholder="photographer@example.com" required/></label>
                <label>Temporary password<input type="password" minLength={8} value={newPhotographer.password} onChange={e => setNewPhotographer(v => ({...v, password:e.target.value}))} placeholder="At least 8 characters" required/></label>
                <p className="admin-hint">Assigned event: <strong>{event?.name || 'Please select an event on the main page first.'}</strong></p>
                <button className="primary-button" type="submit" disabled={photographerBusy || !selectedEvent}>{photographerBusy ? 'Please wait…' : 'Create Photographer Login'}</button>
              </form>
              <div className="photographer-list">
                {photographers.map(person => <div className="photographer-row" key={person.user_id}>
                  <span><strong>{person.display_name}</strong><small>{person.email}</small><small>{person.event_ids.map(id => events.find(ev => ev.id === id)?.name).filter(Boolean).join(', ') || 'No event assigned'}</small></span>
                  <button type="button" className="bulk-delete-button" disabled={photographerBusy} onClick={() => deletePhotographer(person.user_id)}>Remove</button>
                </div>)}
                {!photographers.length && <p className="admin-hint">Photographer accounts မရှိသေးပါ။</p>}
              </div>
            </div>
            <form className="admin-form" onSubmit={createEvent}>
              <h3><CalendarDays size={18}/> Create a marathon event</h3>
              <label>Event name<input value={newEvent.name} onChange={e => setNewEvent(v => ({...v, name:e.target.value}))} placeholder="e.g. Osaka Marathon 2026" required/></label>
              <div className="admin-two-col"><label>URL slug<input value={newEvent.slug} onChange={e => setNewEvent(v => ({...v, slug:e.target.value.toLowerCase().replace(/[^a-z0-9-]/g,'-')}))} placeholder="osaka-marathon-2026" required/></label><label>Event date<input type="date" value={newEvent.event_date} onChange={e => setNewEvent(v => ({...v, event_date:e.target.value}))}/></label></div>
              <label>Location<input value={newEvent.location} onChange={e => setNewEvent(v => ({...v, location:e.target.value}))} placeholder="Osaka, Japan"/></label>
              <label>Description<textarea value={newEvent.description} onChange={e => setNewEvent(v => ({...v, description:e.target.value}))} placeholder="Event details…"/></label>
              <button className="primary-button" type="submit">Create event <ArrowRight size={17}/></button>
            </form>
            <div className="admin-form upload-admin">
              <h3><Upload size={18}/> Upload photos to selected event</h3>
              <p className="admin-hint">{event ? `Selected: ${event.name}` : 'Select an event in the main page first.'}</p>

              {event && <div className="share-link-box">
                <h4><Link2 size={17}/> Customer Share Link</h4>
                <p>ဒီ Event အတွက် Customer တွေကို မျှဝေပေးနိုင်တဲ့ Link ကို ကူးယူပါ။ Customer က Link ဖွင့်တဲ့အခါ ဒီ Event ကို အလိုအလျောက် ရွေးပေးပါမယ်။</p>
                <button className="secondary-button" type="button" onClick={copyEventShareLink}>
                  <Link2 size={17}/> Copy Customer Share Link
                </button>
                {shareLinkMessage && <small>{shareLinkMessage}</small>}
              </div>}

              <label className="admin-file"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setUploadFiles(Array.from(e.target.files || []))}/><Upload size={19}/><span>{uploadFiles.length ? `${uploadFiles.length} file(s) selected` : 'Choose race photos to upload'}</span></label>
              <button className="primary-button" disabled={!event || !uploadFiles.length || uploading} onClick={uploadPhotos}>{uploading ? 'Uploading…' : 'Upload selected photos'}</button>
              <div className="import-divider"><span>OR IMPORT FROM GOOGLE DRIVE</span></div>
              <div className="drive-import-box">
                <h4><HardDrive size={17}/> Google Drive Folder Import</h4>
                <p>Photographer ပေးထားတဲ့ Google Drive folder link ကိုထည့်ပါ။ Folder ကို Service Account email နဲ့ Viewer အဖြစ် Share လုပ်ထားရပါမယ်။</p>
                <label className="drive-link-label">Google Drive folder link
                  <input type="url" value={driveFolderLink} onChange={e => setDriveFolderLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…"/>
                </label>
                <button className="secondary-button" disabled={!event || !driveFolderLink.trim() || driveImporting} onClick={importDriveFolder}>
                  {driveImporting ? <><span className="spinner dark-spinner"/> Importing…</> : <><FolderInput size={17}/> {driveCheckpoint?.folderUrl === driveFolderLink.trim() && (driveCheckpoint?.pageToken || Number(driveCheckpoint?.imported || 0) > 0 || Number(driveCheckpoint?.batches || 0) > 0) ? 'Resume Drive Import' : 'Import photos from Drive'}</>}
                </button>
                {driveImporting && <button type="button" className="drive-pause-button" onClick={pauseDriveImport}><Pause size={17}/> Pause after this batch</button>}
                {(driveImporting || driveCheckpoint) && <div className="drive-status-row">
                  <div className="drive-progress-badge" role="status">
                    <CheckCircle2 size={17}/>
                    <span><strong>Imported: {driveProgress.imported} · Skipped: {driveProgress.skipped}</strong>{driveCheckpoint && <small>Progress saved — safe to resume later</small>}</span>
                  </div>
                  {driveCheckpoint && <button type="button" className="drive-clear-button" disabled={driveImporting} onClick={clearDriveCheckpoint}>
                    <X size={16}/> Clear saved progress
                  </button>}
                </div>}
                <small>Large folders are imported in small batches of 10 photos. Progress is saved after each batch, so you can close the page and resume later using the same event and folder link. Existing Drive photos are automatically skipped.</small>
              </div>
              {event && <div className="event-delete-box">
                <p><strong>Danger zone — Delete Event</strong></p>
                <p>ဒီ Event၊ အဲဒီ Event ထဲက ဓာတ်ပုံဖိုင်များနှင့် ဓာတ်ပုံမှတ်တမ်းများကို အပြီးဖျက်ပါမယ်။</p>
                <button className="bulk-delete-button" disabled={deletingEvent || deletingAllPhotos || uploading || driveImporting} onClick={deleteSelectedEvent}>
                  {deletingEvent ? 'Deleting event and photos…' : 'Delete this event permanently'}
                </button>
                <small>Event အမည်ကို အတိအကျ ရိုက်ထည့်ပြီး ထပ်မံအတည်ပြုမှသာ ဖျက်ပါမယ်။</small>
              </div>}
              {event && photos.length > 0 && <div className="bulk-delete-box">
                <p>ဒီ Event မှာ ဓာတ်ပုံ {photos.length} ပုံ ရှိပါတယ်။ တစ်ပုံချင်းမဖျက်ဘဲ အားလုံးကို တစ်ခါတည်း ဖျက်နိုင်ပါတယ်။</p>
                <button className="bulk-delete-button" disabled={deletingAllPhotos || uploading || driveImporting} onClick={deleteAllEventPhotos}>
                  {deletingAllPhotos ? 'Deleting all photos…' : `Delete all ${photos.length} photos in this event`}
                </button>
                <small>ရွေးထားတဲ့ Event ထဲက ဓာတ်ပုံဖိုင်နဲ့ မှတ်တမ်းတွေကိုသာ ဖျက်ပါမယ်။ တခြား Event တွေကို မထိခိုက်ပါ။</small>
              </div>}
              <div className="admin-photo-list">{photos.slice(0, 12).map(photo => <div key={photo.id}><img src={publicPhotoUrl(photo)} alt=""/><span>{photo.caption || 'Race photo'}</span><button onClick={() => deletePhoto(photo)} title="Delete photo"><X size={15}/></button></div>)}</div>
            </div>
            {adminMessage && <p className="admin-message">{adminMessage}</p>}
          </div>}
        </div>
      </div>}
    </div>
  )
}

export default App
