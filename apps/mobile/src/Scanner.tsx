import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { normalizeScan } from './navigation';

type Props = { activePoint: string | null; onClose: () => void; onScan: (code: string) => void };

export function Scanner({ activePoint, onClose, onScan }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manual, setManual] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(AppState.currentState === 'active');
  const scanned = useRef(false);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  function submit(value: string) {
    if (scanned.current) return;
    const code = normalizeScan(value);
    if (!code) {
      setError('Scannez une carte Fidelopass ou saisissez son code FID-.');
      return;
    }
    scanned.current = true;
    void Haptics.selectionAsync().catch(() => undefined);
    onScan(code);
  }

  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.screen}>
        <KeyboardAvoidingView style={styles.screenContent} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Fermer le scanner" onPress={onClose} style={styles.iconButton}>
            <Ionicons name="close" size={26} color="white" />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>Scanner une carte</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={torch ? 'Éteindre la lampe' : 'Allumer la lampe'}
            accessibilityState={{ disabled: manualMode || !permission?.granted }}
            disabled={manualMode || !permission?.granted} onPress={() => setTorch(!torch)} style={styles.iconButton}>
            <Ionicons name={torch ? 'flash' : 'flash-outline'} size={24} color="white" />
          </Pressable>
        </View>
        {activePoint && <View style={styles.point}><Ionicons name="storefront-outline" size={16} color="#7dd3fc" />
          <Text style={styles.pointName} numberOfLines={2}>{activePoint}</Text></View>}
        {!manualMode && <View style={styles.preview}>
          {permission?.granted ? <>
            {active && <CameraView style={StyleSheet.absoluteFill} facing="back" enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: ['qr', 'code128'] }}
              onBarcodeScanned={({ data }) => submit(data)}
              onMountError={() => setError('Caméra indisponible. Vous pouvez saisir le code de la carte ci-dessous.')} />}
            <View pointerEvents="none" style={styles.frame} />
          </> : <View style={styles.permission}>
            <Ionicons name="camera-outline" size={48} color="#7dd3fc" />
            <Text style={styles.title}>Autorisez la caméra</Text>
            <Text style={styles.description}>Elle sert uniquement à lire les codes des cartes de fidélité.</Text>
            <Pressable accessibilityRole="button" style={styles.button} onPress={() => {
              if (permission && !permission.canAskAgain) {
                void Linking.openSettings().catch(() => Alert.alert('Caméra', 'Autorisez la caméra dans les réglages du téléphone.'));
              } else {
                void requestPermission().catch(() => setError('Impossible de demander l’accès à la caméra.'));
              }
            }}><Text style={styles.buttonText}>{permission && !permission.canAskAgain ? 'Ouvrir les réglages' : 'Autoriser la caméra'}</Text></Pressable>
          </View>}
        </View>}
        {!manualMode && permission?.granted && <Text style={styles.description}>Placez le QR code ou le code-barres dans le cadre.</Text>}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {manualMode && <ScrollView contentContainerStyle={styles.manual} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>Code de la carte</Text>
          <TextInput value={manual} onChangeText={setManual} autoFocus placeholder="FID-XXXXXXXX" placeholderTextColor="#94a3b8" autoCapitalize="characters" autoCorrect={false}
            accessibilityLabel="Code de la carte" style={styles.input} returnKeyType="search" onSubmitEditing={() => submit(manual)} maxLength={64} />
          <Pressable accessibilityRole="button" style={styles.button} onPress={() => submit(manual)}><Text style={styles.buttonText}>Rechercher le client</Text></Pressable>
        </ScrollView>}
        <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => {
          setTorch(false);
          setError('');
          setManualMode(!manualMode);
        }}><Text style={styles.secondaryText}>{manualMode ? 'Revenir à la caméra' : 'Saisir le code'}</Text></Pressable>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f172a', paddingHorizontal: 20 },
  screenContent: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  iconButton: { padding: 12, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  title: { color: 'white', fontSize: 18, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  point: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 8, maxWidth: '90%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: '#1e293b' },
  pointName: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: '#e0f2fe' },
  preview: { flex: 1, minHeight: 120, overflow: 'hidden', borderRadius: 24, marginVertical: 16, backgroundColor: '#020617' },
  frame: { position: 'absolute', top: '18%', bottom: '18%', left: '8%', right: '8%', borderColor: '#7dd3fc', borderWidth: 2, borderRadius: 20 },
  permission: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 20 },
  description: { color: '#cbd5e1', fontSize: 14, textAlign: 'center', lineHeight: 21, paddingHorizontal: 8 },
  manual: { gap: 10, paddingVertical: 18 },
  label: { color: '#e2e8f0', fontWeight: '600' },
  input: { backgroundColor: '#1e293b', color: 'white', borderRadius: 14, padding: 15, fontSize: 17, borderWidth: 1, borderColor: '#334155' },
  button: { backgroundColor: '#7dd3fc', paddingVertical: 15, paddingHorizontal: 20, borderRadius: 14, alignItems: 'center', minHeight: 48 },
  buttonText: { color: '#0c4a6e', fontWeight: '700', fontSize: 15 },
  secondary: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingVertical: 8, marginTop: 6 },
  secondaryText: { color: '#bae6fd', fontWeight: '700', fontSize: 15, textDecorationLine: 'underline' },
  error: { color: '#fda4af', fontSize: 13, textAlign: 'center', paddingTop: 10 },
});
