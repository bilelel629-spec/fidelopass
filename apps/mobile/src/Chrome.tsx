import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import config from '../app.json';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MORE_ITEMS, TABS } from './navigation';

export function Header({ canGoBack, merchant, activePoint, offline, onBack, onReload, onPointSelector }: {
  canGoBack: boolean; merchant: boolean; activePoint: string | null; offline: boolean;
  onBack: () => void; onReload: () => void; onPointSelector: () => void;
}) {
  return <View style={styles.header}>
    <Pressable accessibilityRole="button" accessibilityLabel={canGoBack ? 'Retour' : 'Accueil Fidelopass'} style={styles.headerButton} onPress={onBack}>
      {canGoBack ? <Ionicons name="chevron-back" size={25} color="#334155" /> : <Image source={require('../assets/fidelopass-icon.png')} style={styles.logo} />}
    </Pressable>
    {merchant ? (
      <Pressable accessibilityRole="button" accessibilityLabel={activePoint ? `Point de vente actif, ${activePoint}` : 'Point de vente'}
        accessibilityHint="Ouvre le choix du point de vente" style={styles.pointButton} onPress={onPointSelector}>
        <Ionicons name="storefront-outline" size={20} color="#075985" />
        <View style={styles.pointText}>
          <Text style={styles.caption}>Point de vente</Text>
          <Text style={styles.pointName} numberOfLines={1}>{activePoint ?? 'Voir le point actif'}</Text>
        </View>
        <Ionicons name="chevron-down" size={15} color="#475569" />
      </Pressable>
    ) : <View style={styles.heading}><Text style={styles.brand}>Fidelopass</Text><Text style={styles.caption}>Espace commerçant</Text></View>}
    <Pressable accessibilityRole="button" accessibilityLabel="Actualiser la page" disabled={offline} style={styles.headerButton} onPress={onReload}><Ionicons name="refresh-outline" size={23} color={offline ? '#cbd5e1' : '#475569'} /></Pressable>
  </View>;
}

export function TabBar({ url, offline, onNavigate, onScan, onMore }: { url: string; offline: boolean; onNavigate: (path: string) => void; onScan: () => void; onMore: () => void }) {
  return <View style={styles.tabs}>
    {TABS.map((tab) => {
      const active = new URL(url).pathname === tab.path;
      const scan = tab.title === 'Scanner';
      return <Pressable key={tab.path} accessibilityRole="tab" accessibilityLabel={tab.title} accessibilityState={{ selected: active, disabled: offline }} disabled={offline}
        style={styles.tab} onPress={() => scan ? onScan() : onNavigate(tab.path)}>
        <View style={scan ? styles.scanIcon : undefined}><Ionicons name={tab.icon} size={scan ? 25 : 23} color={scan ? '#fff' : active ? '#075985' : '#475569'} /></View>
        <Text style={[styles.tabLabel, active && styles.active]}>{tab.title}</Text>
      </Pressable>;
    })}
    <Pressable accessibilityRole="tab" accessibilityLabel="Toutes les fonctionnalités" style={styles.tab} onPress={onMore}><Ionicons name="grid-outline" size={23} color="#64748b" /><Text style={styles.tabLabel}>Plus</Text></Pressable>
  </View>;
}

export function MoreMenu({ visible, offline, onClose, onNavigate, onPointSelector }: { visible: boolean; offline: boolean; onClose: () => void; onNavigate: (path: string) => void; onPointSelector: () => void }) {
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.sheetBackdrop}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fermer le menu" style={StyleSheet.absoluteFill} onPress={onClose} />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.sheetHeader}><Text style={styles.sheetTitle}>Plus</Text><Pressable accessibilityRole="button" accessibilityLabel="Fermer le menu" style={styles.headerButton} onPress={onClose}><Ionicons name="close" size={26} color="#334155" /></Pressable></View>
        <ScrollView contentContainerStyle={styles.menu}>
          {MORE_ITEMS.map((item) => <Pressable key={item.path} accessibilityRole="button" style={styles.menuItem} disabled={offline} onPress={() => onNavigate(item.path)}>
            <View style={styles.menuIcon}><Ionicons name={item.icon} color="#0369a1" size={24} /></View><Text style={styles.menuText}>{item.title}</Text><Ionicons name="chevron-forward" color="#94a3b8" size={18} />
          </Pressable>)}
          <Pressable accessibilityRole="button" style={styles.menuItem} onPress={onPointSelector}><View style={styles.menuIcon}><Ionicons name="swap-horizontal-outline" color="#0369a1" size={24} /></View><Text style={styles.menuText}>Changer de point de vente / déconnexion</Text></Pressable>
          <Text style={styles.version}>Fidelopass · Version {config.expo.version}</Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e2e8f0' },
  headerButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }, logo: { width: 34, height: 34, borderRadius: 10 },
  heading: { flex: 1, paddingLeft: 6 }, brand: { fontSize: 18, fontWeight: '800', color: '#0f172a', letterSpacing: -0.5 }, caption: { fontSize: 11, color: '#64748b', paddingTop: 1 },
  pointButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12, backgroundColor: '#f0f9ff' },
  pointText: { flex: 1 },
  pointName: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  tabs: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e2e8f0', paddingVertical: 7 },
  tab: { flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: 4 }, tabLabel: { fontSize: 12, color: '#475569', fontWeight: '600', textAlign: 'center' }, active: { color: '#075985' },
  scanIcon: { backgroundColor: '#075985', width: 46, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sheetBackdrop: { flex: 1, backgroundColor: '#0f172a88', justifyContent: 'flex-end' }, sheet: { backgroundColor: '#fff', maxHeight: '85%', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 10 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 22, paddingRight: 10, paddingBottom: 8 }, sheetTitle: { fontSize: 22, fontWeight: '700', color: '#0f172a', flex: 1 },
  menu: { paddingHorizontal: 16, paddingBottom: 16, gap: 3 }, menuItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingHorizontal: 6, minHeight: 56 },
  menuIcon: { width: 42, height: 42, backgroundColor: '#f0f9ff', borderRadius: 13, alignItems: 'center', justifyContent: 'center' }, menuText: { flex: 1, fontSize: 15, fontWeight: '600', color: '#334155' }, version: { fontSize: 12, color: '#94a3b8', textAlign: 'center', marginTop: 20 },
});
