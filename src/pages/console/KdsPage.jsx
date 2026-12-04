import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, ChefHat, Clock, Maximize2, Minimize2,
  PackageCheck, Volume2, VolumeX
} from 'lucide-react';
import { subscribeRealtimeChannel } from '../../api/db';
import { useMutation, useQuery } from '../../api/react';
import { sounds } from '../../utils/audio';
import { useDocumentMeta, useNoIndex, useNow } from '../../utils/hooks';

export default function KdsPage() {
  const { tenant } = useOutletContext();
  const { slug } = useParams();
  const now = useNow(1000);

  const [soundOn, setSoundOn] = useState(true);
  const [isAudioUnlocked, setIsAudioUnlocked] = useState(sounds.isAudioReady());
  const [filterType, setFilterType] = useState('all'); // all | delivery | pickup
  const [filterStatus, setFilterStatus] = useState('active'); // active | placed | preparing | ready
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [checkedItems, setCheckedItems] = useState({}); // { [orderId_itemIndex]: boolean }

  useDocumentMeta(`${tenant.name} · Kitchen Display (KDS)`, tenant.brandColor, tenant.logo);
  useNoIndex();

  useEffect(() => subscribeRealtimeChannel({ tenantId: tenant.id }), [tenant.id]);

  const ordersQuery = useQuery('listOrders', { tenantId: tenant.id });
  const [transition, { pending: transitioning }] = useMutation('transition');

  const orders = ordersQuery.data?.orders;

  // New order sound chime
  const newOrderCount = useMemo(() => {
    return (orders ?? []).filter((o) => o.status === 'placed').length;
  }, [orders]);

  useEffect(() => {
    if (!soundOn || newOrderCount === 0) return undefined;
    sounds.init();
    sounds.playKitchenAlert();
    const id = setInterval(() => {
      sounds.init();
      setIsAudioUnlocked(sounds.isAudioReady());
      sounds.playKitchenAlert();
    }, 8000);
    return () => clearInterval(id);
  }, [soundOn, newOrderCount]);

  const unlockAudio = () => {
    sounds.init();
    setIsAudioUnlocked(sounds.isAudioReady());
    sounds.playKitchenAlert();
  };

  // Screen Wake Lock API to prevent kitchen tablet from dimming
  useEffect(() => {
    let wakeLock = null;
    const requestLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch {
        // wakeLock not supported
      }
    };
    requestLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') requestLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLock) wakeLock.release().catch(() => {});
    };
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const toggleCheck = (key) => {
    sounds.playPop();
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Filter orders relevant for the kitchen
  const activeOrders = useMemo(() => {
    const list = orders ?? [];
    return list
      .filter((o) => ['placed', 'preparing', 'ready'].includes(o.status))
      .filter((o) => filterType === 'all' || o.orderType === filterType)
      .filter((o) => filterStatus === 'active' || o.status === filterStatus)
      .sort((a, b) => a.createdAt - b.createdAt); // oldest first in kitchen
  }, [orders, filterType, filterStatus]);

  const clockString = new Date(now).toLocaleTimeString('en-GB', { hour12: false, timeZone: 'Africa/Lagos' });

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#0c0e12',
      color: '#f3f4f6',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    }}>
      {/* Top Header Bar */}
      <header style={{
        backgroundColor: '#161922',
        borderBottom: '1px solid #282d3d',
        padding: '12px 20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Link
            to={`/staff/${slug}/orders`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              color: '#9ca3af',
              textDecoration: 'none',
              fontSize: '0.88rem',
              fontWeight: 600,
              backgroundColor: '#202534',
              padding: '6px 12px',
              borderRadius: 8
            }}
          >
            <ArrowLeft size={16} /> Exit KDS
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ChefHat size={22} style={{ color: 'var(--brand, #f97316)' }} />
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, letterSpacing: '-0.02em', color: '#fff' }}>
              {tenant.name} <span style={{ fontSize: '0.85rem', fontWeight: 500, color: '#9ca3af' }}>Kitchen Display</span>
            </h1>
          </div>
        </div>

        {/* Center Filter Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', backgroundColor: '#0c0e12', padding: 3, borderRadius: 8 }}>
            {[['active', 'All Active'], ['placed', 'New'], ['preparing', 'Cooking'], ['ready', 'Ready']].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilterStatus(k)}
                style={{
                  background: filterStatus === k ? '#f97316' : 'transparent',
                  color: filterStatus === k ? '#fff' : '#9ca3af',
                  border: 'none',
                  padding: '6px 12px',
                  borderRadius: 6,
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer'
                }}
              >
                {label} {k === 'placed' && newOrderCount > 0 && `(${newOrderCount})`}
              </button>
            ))}
          </div>

          <div style={{ display: 'inline-flex', backgroundColor: '#0c0e12', padding: 3, borderRadius: 8 }}>
            {[['all', 'All'], ['delivery', 'Delivery'], ['pickup', 'Pickup']].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilterType(k)}
                style={{
                  background: filterType === k ? '#374151' : 'transparent',
                  color: filterType === k ? '#fff' : '#9ca3af',
                  border: 'none',
                  padding: '6px 10px',
                  borderRadius: 6,
                  fontWeight: 600,
                  fontSize: '0.82rem',
                  cursor: 'pointer'
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Actions & Clock */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            onClick={() => setSoundOn(!soundOn)}
            style={{
              background: soundOn ? '#065f46' : '#374151',
              color: '#fff',
              border: 'none',
              padding: '6px 12px',
              borderRadius: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.82rem',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
            {soundOn ? 'Sound On' : 'Muted'}
          </button>

          <button
            onClick={toggleFullscreen}
            style={{
              background: '#202534',
              color: '#f3f4f6',
              border: 'none',
              padding: '6px 12px',
              borderRadius: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.82rem',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {isFullscreen ? 'Exit Full' : 'Fullscreen'}
          </button>

          <div style={{
            fontSize: '1.1rem',
            fontWeight: 800,
            fontFamily: 'monospace',
            backgroundColor: '#0c0e12',
            padding: '4px 10px',
            borderRadius: 6,
            border: '1px solid #282d3d',
            color: '#38bdf8'
          }}>
            {clockString}
          </div>
        </div>
      </header>

      {/* Autoplay Warning / Alarm Audio Unlock Banner */}
      {!isAudioUnlocked && soundOn && (
        <div style={{
          background: '#b45309',
          color: '#fff',
          padding: '10px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '0.88rem',
          fontWeight: 600,
        }}>
          <span>🔊 Kitchen Alarm is currently waiting for your permission to play sound in this browser.</span>
          <button
            onClick={unlockAudio}
            style={{
              background: '#fff',
              color: '#92400e',
              border: 'none',
              padding: '6px 14px',
              borderRadius: 6,
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: 'pointer',
            }}
          >
            Enable & Test Alarm
          </button>
        </div>
      )}

      {/* Main Ticket Grid */}
      <main style={{
        flex: 1,
        padding: 20,
        overflowY: 'auto',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
        gap: 18,
        alignContent: 'start'
      }}>
        {activeOrders.length === 0 ? (
          <div style={{
            gridColumn: '1 / -1',
            textAlign: 'center',
            padding: '80px 20px',
            color: '#6b7280'
          }}>
            <ChefHat size={48} style={{ opacity: 0.4, marginBottom: 12 }} />
            <h2 style={{ fontSize: '1.4rem', color: '#9ca3af', margin: '0 0 8px 0' }}>All Caught Up!</h2>
            <p style={{ margin: 0, fontSize: '0.95rem' }}>No orders currently waiting in the kitchen.</p>
          </div>
        ) : (
          activeOrders.map((o) => {
            const ageMinutes = Math.floor((now - o.createdAt) / 60000);
            const isVeryLate = ageMinutes >= 20;
            const isLate = ageMinutes >= 10;

            const borderColor = isVeryLate ? '#ef4444' : isLate ? '#f59e0b' : o.status === 'placed' ? '#3b82f6' : '#374151';
            const headerBg = isVeryLate ? '#450a0a' : isLate ? '#451a03' : o.status === 'placed' ? '#172554' : '#1e2330';

            return (
              <div
                key={o.id}
                style={{
                  backgroundColor: '#161922',
                  borderRadius: 12,
                  border: `2px solid ${borderColor}`,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                  boxShadow: isVeryLate ? '0 0 16px rgba(239, 68, 68, 0.3)' : '0 4px 12px rgba(0,0,0,0.4)'
                }}
              >
                {/* Ticket Top Header */}
                <div style={{
                  backgroundColor: headerBg,
                  padding: '12px 14px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderBottom: '1px solid rgba(255,255,255,0.08)'
                }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '1.3rem', fontWeight: 900, color: '#fff' }}>{o.id}</span>
                      <span style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        padding: '2px 8px',
                        borderRadius: 4,
                        backgroundColor: o.orderType === 'delivery' ? '#0369a1' : '#7c2d12',
                        color: '#fff'
                      }}>
                        {o.orderType}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#cbd5e1', marginTop: 2 }}>
                      {o.customer.name} · {o.items.reduce((s, l) => s + l.qty, 0)} items
                    </div>
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    <div style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: '0.85rem',
                      fontWeight: 800,
                      color: isVeryLate ? '#fca5a5' : isLate ? '#fde047' : '#94a3b8'
                    }}>
                      <Clock size={14} /> {ageMinutes}m
                    </div>
                    {isVeryLate && (
                      <div style={{ fontSize: '0.7rem', color: '#ef4444', fontWeight: 800, textTransform: 'uppercase' }}>
                        Rush Ticket
                      </div>
                    )}
                  </div>
                </div>

                {/* Ticket Line Items (Interactive Checklist) */}
                <div style={{ flex: 1, padding: '14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {o.items.map((item, idx) => {
                    const checkKey = `${o.id}_${idx}`;
                    const done = !!checkedItems[checkKey];

                    return (
                      <div
                        key={idx}
                        onClick={() => toggleCheck(checkKey)}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          padding: '8px 10px',
                          borderRadius: 8,
                          backgroundColor: done ? '#13161f' : '#1a1e2b',
                          cursor: 'pointer',
                          opacity: done ? 0.45 : 1,
                          textDecoration: done ? 'line-through' : 'none',
                          border: done ? '1px dashed #374151' : '1px solid transparent',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <div style={{
                          minWidth: 26,
                          height: 26,
                          borderRadius: 6,
                          backgroundColor: done ? '#059669' : '#374151',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 800,
                          fontSize: '0.85rem'
                        }}>
                          {done ? <Check size={16} /> : `${item.qty}×`}
                        </div>

                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#f8fafc' }}>
                            {item.name}
                          </div>
                          {item.modifiers && item.modifiers.length > 0 && (
                            <div style={{ fontSize: '0.8rem', color: '#93c5fd', marginTop: 2, fontWeight: 500 }}>
                              + {item.modifiers.join(', ')}
                            </div>
                          )}
                          {item.note && (
                            <div style={{
                              display: 'inline-block',
                              fontSize: '0.75rem',
                              color: '#fef08a',
                              backgroundColor: '#854d0e',
                              padding: '2px 6px',
                              borderRadius: 4,
                              marginTop: 4,
                              fontWeight: 600
                            }}>
                              Note: {item.note}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {o.note && (
                    <div style={{
                      backgroundColor: '#2e1065',
                      color: '#e9d5ff',
                      padding: '8px 10px',
                      borderRadius: 6,
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      marginTop: 4
                    }}>
                      Order Note: {o.note}
                    </div>
                  )}
                </div>

                {/* Bottom Bump Actions */}
                <div style={{
                  padding: '12px 14px',
                  backgroundColor: '#12151d',
                  borderTop: '1px solid #232838',
                  display: 'flex',
                  gap: 8
                }}>
                  {o.status === 'placed' && (
                    <>
                      <button
                        disabled={transitioning}
                        onClick={() => transition({ orderId: o.id, action: 'accept' })}
                        style={{
                          flex: 1,
                          backgroundColor: '#16a34a',
                          color: '#fff',
                          border: 'none',
                          padding: '12px 8px',
                          borderRadius: 8,
                          fontWeight: 800,
                          fontSize: '0.88rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6
                        }}
                      >
                        <ChefHat size={16} /> Cook Fresh
                      </button>
                      <button
                        disabled={transitioning}
                        onClick={() => transition({ orderId: o.id, action: 'quick_pack' })}
                        title="Food is already in warmers; mark packed and ready immediately"
                        style={{
                          flex: 1,
                          backgroundColor: '#ea580c',
                          color: '#fff',
                          border: 'none',
                          padding: '12px 8px',
                          borderRadius: 8,
                          fontWeight: 800,
                          fontSize: '0.88rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6
                        }}
                      >
                        ⚡ Pack Now
                      </button>
                    </>
                  )}

                  {o.status === 'preparing' && (
                    <button
                      disabled={transitioning}
                      onClick={() => transition({ orderId: o.id, action: 'ready' })}
                      style={{
                        flex: 1,
                        backgroundColor: '#2563eb',
                        color: '#fff',
                        border: 'none',
                        padding: '12px',
                        borderRadius: 8,
                        fontWeight: 800,
                        fontSize: '0.95rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6
                      }}
                    >
                      <PackageCheck size={18} /> Mark Plated & Ready
                    </button>
                  )}

                  {o.status === 'ready' && (
                    <button
                      disabled={transitioning}
                      onClick={() => {
                        if (o.orderType === 'pickup') {
                          transition({ orderId: o.id, action: 'collect' });
                        } else {
                          const activeRider = (tenant.riders || []).find((r) => r.active);
                          if (activeRider) {
                            transition({ orderId: o.id, action: 'dispatch', ctx: { riderId: activeRider.id } });
                          } else {
                            transition({ orderId: o.id, action: 'dispatch', ctx: { riderId: 'external' } });
                          }
                        }
                      }}
                      style={{
                        flex: 1,
                        backgroundColor: '#059669',
                        color: '#fff',
                        border: 'none',
                        padding: '12px',
                        borderRadius: 8,
                        fontWeight: 800,
                        fontSize: '0.95rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6
                      }}
                    >
                      <Check size={18} /> {o.orderType === 'pickup' ? 'Handed to Customer' : 'Dispatch / Ready'}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
}
