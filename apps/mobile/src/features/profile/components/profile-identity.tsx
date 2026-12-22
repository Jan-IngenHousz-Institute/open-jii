import React from "react";
import { View } from "react-native";
import { themeFonts } from "~/shared/theme/tokens.generated";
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
    <View className="my-6 items-center">
      <Avatar
        uri={imageUri}
        initials={initialsFrom(name)}
        size={80}
        backgroundClassName="bg-secondary"
        textClassName="text-secondary-foreground"
      />
      <Text
        className="text-foreground mb-1 mt-3"
        style={{ fontFamily: themeFonts.bold, fontSize: 18 }}
        numberOfLines={1}
      >
        {name}
      </Text>
      <Text className="text-muted-foreground text-[13px]" numberOfLines={1}>
        {email}
      </Text>
    </View>
  );
}
