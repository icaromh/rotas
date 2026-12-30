import React from 'react';
import { NativeTabs } from 'expo-router/native-tabs';
import { useTranslation } from 'react-i18next';
import { useMobileStore } from '../../src/store/useMobileStore';

import { COLORS } from '../../src/theme/tokens';

export const unstable_settings = {
  initialRouteName: 'live',
};

export default function TabsLayout() {
  const { t } = useTranslation();
  const liveExplore = useMobileStore((s) => s.liveExplore);

  return (
    <NativeTabs
      hidden={liveExplore}
      tintColor={COLORS.brandPrimary}
      badgeBackgroundColor={COLORS.rewardGold}
    >
      <NativeTabs.Trigger name="live">
        <NativeTabs.Trigger.Icon
          sf={{ default: 'record.circle', selected: 'record.circle.fill' }}
        />
        <NativeTabs.Trigger.Label>{t('nav.live')}</NativeTabs.Trigger.Label>
        {liveExplore ? <NativeTabs.Trigger.Badge>●</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="planner">
        <NativeTabs.Trigger.Icon sf={{ default: 'map', selected: 'map.fill' }} />
        <NativeTabs.Trigger.Label>{t('nav.planner')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="analytics">
        <NativeTabs.Trigger.Icon sf={{ default: 'trophy', selected: 'trophy.fill' }} />
        <NativeTabs.Trigger.Label>{t('nav.analytics')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
        <NativeTabs.Trigger.Label>{t('nav.settings')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
