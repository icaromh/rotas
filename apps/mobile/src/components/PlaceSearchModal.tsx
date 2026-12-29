import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useMobileStore, type SavedPlace } from '../store/useMobileStore';
import { getCurrentFix } from '../location/backgroundGps';
import { searchPlacesNative } from '../../modules/rotas-fog-tiles';

interface PlaceSearchRow {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
}

async function searchPlacesPhoton(
  query: string,
  lat: number,
  lng: number,
): Promise<PlaceSearchRow[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&limit=8`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'RotasMobile/2.29 (https://www.rotas.cc)' },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { features?: any[] };
  const out: PlaceSearchRow[] = [];
  for (let i = 0; i < (data.features || []).length; i++) {
    const f = data.features![i];
    const coords = f?.geometry?.coordinates;
    const p = f?.properties || {};
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const street = [p.street, p.housenumber].filter(Boolean).join(', ');
    const label = street || p.name || p.city || query;
    const subtitle = [p.postcode, p.city || p.locality, p.state, p.country]
      .filter((v) => v && v !== label)
      .join(', ');
    out.push({
      id: `photon-${i}-${coords[0]}-${coords[1]}`,
      label,
      subtitle,
      lat: Number(coords[1]),
      lng: Number(coords[0]),
    });
  }
  return out;
}

interface PlaceSearchModalProps {
  visible: boolean;
  target: 'start' | 'destination';
  biasCenter: { lat: number; lng: number };
  onClose: () => void;
  onSelectPlace: (place: SavedPlace | 'current_location') => void;
  onPickOnMap?: () => void;
}

export function PlaceSearchModal({
  visible,
  target,
  biasCenter,
  onClose,
  onSelectPlace,
  onPickOnMap,
}: PlaceSearchModalProps) {
  const { t } = useTranslation();
  const homePlace = useMobileStore((s) => s.homePlace);
  const setHomePlace = useMobileStore((s) => s.setHomePlace);
  const recentSearches = useMobileStore((s) => s.recentSearches);
  const addRecentSearch = useMobileStore((s) => s.addRecentSearch);
  const clearRecentSearches = useMobileStore((s) => s.clearRecentSearches);
  const livePosition = useMobileStore((s) => s.livePosition);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const showToast = useMobileStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchRow[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [editingHome, setEditingHome] = useState(false);
  const [locating, setLocating] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (!visible) {
      setQuery('');
      setResults([]);
      setEditingHome(false);
      setIsSearching(false);
    }
  }

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [visible]);

  const biasRef = useRef(biasCenter);
  useEffect(() => {
    biasRef.current = biasCenter;
  }, [biasCenter]);

  useEffect(() => {
    const q = query.trim();
    if (!visible || q.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setIsSearching(true);
      const c = biasRef.current;
      void (async () => {
        try {
          // 1. Primary: Native iOS Apple MapKit MKLocalSearch (fast, free, accurate residential addresses)
          const nativeRows = await searchPlacesNative(q, c.lat, c.lng);
          if (cancelled) return;
          if (nativeRows.length > 0) {
            setResults(
              nativeRows.map((r, idx) => ({
                id: `mk-${idx}-${r.lat}-${r.lng}`,
                label: r.label,
                subtitle: r.subtitle,
                lat: r.lat,
                lng: r.lng,
              })),
            );
            return;
          }
          // 2. Fallback: Komoot Photon geocoder
          const photonRows = await searchPlacesPhoton(q, c.lat, c.lng);
          if (!cancelled) setResults(photonRows);
        } catch {
          if (!cancelled) setResults([]);
        } finally {
          if (!cancelled) setIsSearching(false);
        }
      })();
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, visible]);

  const handlePickPlace = (place: SavedPlace) => {
    void Haptics.selectionAsync();
    Keyboard.dismiss();
    if (editingHome) {
      setHomePlace(place);
      setEditingHome(false);
      setQuery('');
      setResults([]);
      showToast(t('plannerUi.homeSaved'), 'success');
      return;
    }
    addRecentSearch(place);
    onSelectPlace(place);
    onClose();
  };

  const handlePickCurrentLocation = async () => {
    void Haptics.selectionAsync();
    if (livePosition) {
      if (editingHome) {
        setHomePlace({
          label: t('plannerUi.currentLocation'),
          lat: livePosition.lat,
          lng: livePosition.lng,
        });
        setEditingHome(false);
        showToast(t('plannerUi.homeSaved'), 'success');
        return;
      }
      onSelectPlace('current_location');
      onClose();
      return;
    }
    setLocating(true);
    try {
      const fix = await getCurrentFix();
      if (!fix) {
        showToast(t('mobile.gpsDenied'), 'error');
        return;
      }
      setLivePosition(fix);
      onSelectPlace('current_location');
      onClose();
    } finally {
      setLocating(false);
    }
  };

  const showQuickPicks = query.trim().length < 2;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* Top rounded search pill */}
        <View style={styles.searchWrap}>
          <View style={styles.searchPill}>
            <Pressable
              onPress={() => {
                if (editingHome) {
                  setEditingHome(false);
                  setQuery('');
                } else {
                  onClose();
                }
              }}
              hitSlop={10}
              style={styles.backBtn}
            >
              <Ionicons name="arrow-back" size={20} color="#1c1917" />
            </Pressable>
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              placeholder={
                editingHome
                  ? t('plannerUi.searchHomePlaceholder')
                  : target === 'start'
                    ? t('plannerUi.searchStartPlaceholder')
                    : t('plannerUi.enterDestination')
              }
              placeholderTextColor="#8c867a"
              returnKeyType="search"
              style={styles.input}
            />
            {isSearching ? (
              <ActivityIndicator size="small" color="#4a6b46" />
            ) : query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={19} color="#a8a29e" />
              </Pressable>
            ) : null}
          </View>
        </View>

        {showQuickPicks ? (
          <View style={styles.body}>
            {/* Home row */}
            <Pressable
              onPress={() => {
                if (homePlace && !editingHome) {
                  handlePickPlace(homePlace);
                } else {
                  setEditingHome(true);
                  inputRef.current?.focus();
                }
              }}
              style={styles.row}
            >
              <View style={[styles.iconTile, { backgroundColor: '#dbeafe' }]}>
                <Ionicons name="home" size={20} color="#2563eb" />
              </View>
              <View style={styles.rowTextWrap}>
                <Text style={styles.rowTitle}>{t('plannerUi.home')}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {homePlace ? homePlace.label : t('plannerUi.setHomeHint')}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setEditingHome(true);
                  inputRef.current?.focus();
                }}
                hitSlop={10}
                style={styles.editBtn}
              >
                <Ionicons name="pencil" size={18} color="#ea580c" />
              </Pressable>
            </Pressable>

            {/* Current location row */}
            <Pressable onPress={handlePickCurrentLocation} disabled={locating} style={styles.row}>
              <View style={[styles.iconTile, { backgroundColor: '#e5eadc' }]}>
                {locating ? (
                  <ActivityIndicator size="small" color="#4a6b46" />
                ) : (
                  <Ionicons name="navigate" size={19} color="#4a6b46" />
                )}
              </View>
              <View style={styles.rowTextWrap}>
                <Text style={styles.rowTitle}>{t('plannerUi.currentLocation')}</Text>
              </View>
            </Pressable>

            {/* Choose on map row */}
            {onPickOnMap && !editingHome && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  Keyboard.dismiss();
                  onClose();
                  onPickOnMap();
                }}
                style={styles.row}
              >
                <View style={[styles.iconTile, { backgroundColor: '#ffedd5' }]}>
                  <Ionicons name="pin" size={19} color="#ea580c" />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle}>{t('plannerUi.chooseOnMap')}</Text>
                </View>
              </Pressable>
            )}

            {/* Recent searches */}
            {recentSearches.length > 0 && !editingHome && (
              <View style={styles.recentSection}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>{t('plannerUi.recentSearches')}</Text>
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      clearRecentSearches();
                    }}
                    hitSlop={8}
                  >
                    <Text style={styles.clearLink}>{t('plannerUi.clear')}</Text>
                  </Pressable>
                </View>

                <FlatList
                  data={recentSearches}
                  keyExtractor={(item, idx) => `${item.lat}:${item.lng}:${idx}`}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item }) => (
                    <Pressable onPress={() => handlePickPlace(item)} style={styles.row}>
                      <View style={[styles.iconTile, { backgroundColor: '#e7e2d7' }]}>
                        <Ionicons name="location" size={19} color="#57534e" />
                      </View>
                      <View style={styles.rowTextWrap}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {item.label}
                        </Text>
                        {item.subtitle ? (
                          <Text style={styles.rowSub} numberOfLines={1}>
                            {item.subtitle}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  )}
                />
              </View>
            )}
          </View>
        ) : (
          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.resultsList}
            ListEmptyComponent={
              !isSearching ? (
                <Text style={styles.emptyText}>{t('plannerUi.noPlacesFound')}</Text>
              ) : undefined
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
                    handlePickPlace({
                      label: item.label,
                      subtitle: item.subtitle,
                      lat: item.lat,
                      lng: item.lng,
                    });
                  }
                }}
                style={styles.row}
              >
                <View style={[styles.iconTile, { backgroundColor: '#e7e2d7' }]}>
                  <Ionicons name="location" size={19} color="#4a6b46" />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {item.subtitle ? (
                    <Text style={styles.rowSub} numberOfLines={2}>
                      {item.subtitle}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            )}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f4ee' },
  searchWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 },
  searchPill: {
    height: 50,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: '#1c1917',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 10,
  },
  backBtn: { padding: 2 },
  input: { flex: 1, fontSize: 16, fontWeight: '500', color: '#1c1917' },
  body: { flex: 1, paddingHorizontal: 16 },
  resultsList: { paddingHorizontal: 16, paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 11,
  },
  iconTile: {
    width: 42,
    height: 42,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextWrap: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: '#1c1917' },
  rowSub: { fontSize: 13, color: '#78716c', marginTop: 2 },
  editBtn: { padding: 6 },
  recentSection: { flex: 1, marginTop: 18 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#1c1917' },
  clearLink: { fontSize: 15, fontWeight: '600', color: '#ea580c' },
  emptyText: { textAlign: 'center', color: '#78716c', marginTop: 32, fontSize: 14 },
});
