import React from "react";
import { View } from "react-native";
import { Avatar } from "~/shared/ui/Avatar";
import { Text } from "~/shared/ui/text";

interface ProfileIdentityProps {
  name?: string;
  email?: string;
  imageUri?: string;
}

function initialsFrom(name: string | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "JII";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function ProfileIdentity({ name, email, imageUri }: ProfileIdentityProps) {
  return (
    <View className="mb-8 mt-3 flex-row items-center gap-4">
      <Avatar
        uri={imageUri}
        initials={initialsFrom(name)}
        size={64}
        backgroundClassName="bg-secondary"
        textClassName="text-secondary-foreground"
      />
      <View className="min-w-0 flex-1">
        <Text className="text-foreground text-[22px] font-semibold leading-[28px]">{name}</Text>
        <Text className="text-muted-foreground text-[14px]">{email}</Text>
      </View>
    </View>
  );
}
