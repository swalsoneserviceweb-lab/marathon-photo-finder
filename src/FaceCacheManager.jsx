import React, { useCallback, useEffect, useState } from 'react'
import {
  clearFaceDescriptorCache,
  getFaceDescriptorCacheStats
} from './faceSearch'

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function FaceCacheManager({ eventId, onMessage }) {
  const [stats, setStats] = useState({ available: true, count: 0, estimatedBytes: 0 })
  const [busy, setBusy] = useState(false)

  const refreshStats = useCallback(async () => {
    const next = await getFaceDescriptorCacheStats(eventId || null)
    setStats(next)
  }, [eventId])

  useEffect(() => {
    let active = true
    getFaceDescriptorCacheStats(eventId || null).then(next => {
      if (active) setStats(next)
    })
    return () => { active = false }
  }, [eventId])

  async function handleClear() {
    const scope = eventId ? 'ဒီ Event' : 'အားလုံး'
    if (!window.confirm(`${scope} ရဲ့ Face Search Cache ကို ရှင်းမှာ သေချာပါသလား။ နောက်တစ်ကြိမ်ရှာတဲ့အခါ ဓာတ်ပုံတွေကို ပြန်လည်စစ်ဆေးပါမယ်။`)) return

    setBusy(true)
    const ok = await clearFaceDescriptorCache(eventId || null)
    await refreshStats()
    setBusy(false)
    if (onMessage) onMessage(ok ? `${scope} ရဲ့ Face Search Cache ကို ရှင်းပြီးပါပြီ။` : 'Cache ကို ရှင်းမရပါ။ Browser ကို refresh လုပ်ပြီး ထပ်စမ်းပါ။')
  }

  return (
    <div style={{ marginTop: 20, padding: 16, border: '1px solid #dbe3ec', borderRadius: 12, background: '#f8fafc' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: '0 0 5px', fontSize: 17 }}>Face Search Cache</h3>
          <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>
            {eventId ? 'လက်ရှိရွေးထားတဲ့ Event အတွက် Browser ထဲမှာ သိမ်းထားတဲ့ Cache' : 'Browser ထဲရှိ Cache အားလုံး'}
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={refreshStats} disabled={busy}>
          Refresh
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, margin: '15px 0' }}>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 9, padding: 12 }}>
          <small style={{ color: '#64748b' }}>Cached photos</small>
          <div style={{ fontSize: 23, fontWeight: 700 }}>{stats.available ? stats.count : '—'}</div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 9, padding: 12 }}>
          <small style={{ color: '#64748b' }}>Estimated size</small>
          <div style={{ fontSize: 23, fontWeight: 700 }}>{stats.available ? formatBytes(stats.estimatedBytes) : '—'}</div>
        </div>
      </div>

      <button type="button" className="bulk-delete-button" onClick={handleClear} disabled={busy || !stats.available}>
        {busy ? 'Clearing cache…' : `Clear ${eventId ? 'this event' : 'all'} cache`}
      </button>
      <p style={{ margin: '9px 0 0', color: '#64748b', fontSize: 12, lineHeight: 1.5 }}>
        Cache သည် ဒီ Browser ၏ IndexedDB ထဲတွင်သာ ရှိပြီး Supabase သို့ မတင်ပါ။ ရှင်းလိုက်ပါက နောက်တစ်ကြိမ် Face Search တွင် ပြန်လည်စစ်ဆေးရပါမည်။
      </p>
    </div>
  )
}
