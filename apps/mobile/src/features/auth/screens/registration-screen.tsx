import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useEffect, useState } from "react";
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  View,
} from "react-native";
import {
  requestRegistrationEmailCode,
  verifyRegistrationEmailCode,
} from "~/features/auth/api/registration.api";
import { OfflineBanner } from "~/features/auth/components/offline-banner";
import type {
  RegistrationFieldError,
  RegistrationFormValues,
} from "~/features/auth/domain/registration-form";
import { isValidEmail, validateRegistration } from "~/features/auth/domain/registration-form";
import { useLogout } from "~/features/auth/hooks/use-logout";
import { useRegistration } from "~/features/auth/hooks/use-registration";
import { useRegistrationTerms } from "~/features/auth/hooks/use-registration-terms";
import { useSession } from "~/features/auth/hooks/use-session";
import { reloadSessionFromServer } from "~/features/auth/services/auth";
import { useTranslation } from "~/shared/i18n";
import { createLogger } from "~/shared/observability/logger";
import { Button } from "~/shared/ui/Button";
import { Checkbox } from "~/shared/ui/Checkbox";
import { Input } from "~/shared/ui/Input";
import { OTPInput } from "~/shared/ui/OTPInput";
import { CtfRichText } from "~/shared/ui/ctf-rich-text";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const log = createLogger("registration");

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 30;

// Better Auth error codes that mean the person typed a wrong or stale code.
const WRONG_CODE_ERRORS = new Set(["INVALID_OTP", "OTP_EXPIRED"]);

const FIELD_ERROR_KEYS: Record<RegistrationFieldError, string> = {
  email: "auth:errors.invalidEmail",
  firstName: "auth:registration.firstNameError",
  lastName: "auth:registration.lastNameError",
  acceptedTerms: "auth:registration.acceptTermsError",
};

export default function RegistrationScreen() {
  const themeColors = useThemeColors();
  const { t, i18n } = useTranslation(["common", "auth"]);
  const { user } = useSession();
  const logout = useLogout();
  const registration = useRegistration();
  const { data: online, refetch } = useIsOnline({ confirm: true });
  const { terms, failed: termsFailed, retry: retryTerms } = useRegistrationTerms(i18n.language);
  const [showTerms, setShowTerms] = useState(false);

  // ORCID accounts without a public email carry the ORCID iD in the email column.
  const needsEmail = !isValidEmail(user?.email);

  const [values, setValues] = useState<RegistrationFormValues>({
    email: "",
    firstName: "",
    lastName: "",
    acceptedTerms: false,
    newsletterOptIn: false,
  });
  const [errors, setErrors] = useState<Partial<Record<RegistrationFieldError, string>>>({});
  const [step, setStep] = useState<"form" | "otp">("form");
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState<string | undefined>();
  const [isWorking, setIsWorking] = useState(false);
  // A verified code is spent, so a retry after a failed profile save must not verify it again.
  const [emailVerified, setEmailVerified] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [retryingConnection, setRetryingConnection] = useState(false);

  const isBusy = isWorking || registration.isPending;
  const actionDisabled = isBusy || online === false || !terms;
  const email = values.email.trim().toLowerCase();

  function retryConnection() {
    setRetryingConnection(true);
    void refetch().finally(() => setRetryingConnection(false));
  }

  // The session cookie can say unregistered for a day after registering on the web or another
  // phone, so the database decides each time this screen opens or the app returns.
  useEffect(() => {
    const recheck = () => void reloadSessionFromServer().catch(() => undefined);
    recheck();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") recheck();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  function update<K extends keyof RegistrationFormValues>(
    key: K,
    value: RegistrationFormValues[K],
  ) {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (key in errors) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function register() {
    if (!values.acceptedTerms || !terms) return;
    await registration.mutateAsync({
      acceptedTerms: values.acceptedTerms,
      termsVersion: terms.version,
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      avatarUrl: user?.image ?? null,
      newsletterOptIn: values.newsletterOptIn,
    });
  }

  async function onSubmit() {
    if (actionDisabled) return;
    const fieldErrors = validateRegistration(values, { needsEmail });
    if (fieldErrors.length > 0) {
      setErrors(
        Object.fromEntries(fieldErrors.map((field) => [field, t(FIELD_ERROR_KEYS[field])])),
      );
      return;
    }

    setIsWorking(true);
    try {
      if (needsEmail) {
        const sendError = await sendCode();
        if (sendError) {
          setErrors({ email: sendError });
          return;
        }
        setOtp("");
        setOtpError(undefined);
        setStep("otp");
        return;
      }
      await register();
    } catch {
      // useRegistration reports its own failure.
    } finally {
      setIsWorking(false);
    }
  }

  /** Returns a message to show when the code could not be sent. */
  async function sendCode(): Promise<string | undefined> {
    try {
      const result = await requestRegistrationEmailCode(email);
      if (result?.error) return result.error.message ?? t("auth:errors.sendFailed");
      setResendIn(RESEND_COOLDOWN_SECONDS);
      return undefined;
    } catch (error) {
      log.warn("registration code send failed", { err: (error as Error)?.message });
      return t("auth:errors.sendFailed");
    }
  }

  async function onResend() {
    if (actionDisabled || resendIn > 0) return;
    setIsWorking(true);
    setOtp("");
    setOtpError(await sendCode());
    setIsWorking(false);
  }

  async function verifyAndRegister(code: string) {
    if (actionDisabled) return;
    setIsWorking(true);
    try {
      if (!emailVerified) {
        if (!(await verifyEmail(code))) return;
        setEmailVerified(true);
      }
      await register();
    } catch {
      // useRegistration reports its own failure.
    } finally {
      setIsWorking(false);
    }
  }

  /** Returns whether the account now carries the entered address. */
  async function verifyEmail(code: string): Promise<boolean> {
    try {
      const result = await verifyRegistrationEmailCode(email, code);
      if (!result?.error) return true;
      setOtpError(
        WRONG_CODE_ERRORS.has(result.error.code ?? "")
          ? t("auth:errors.expiredOtp")
          : (result.error.message ?? t("auth:errors.verifyFailed")),
      );
      return false;
    } catch (error) {
      log.warn("registration code verify failed", { err: (error as Error)?.message });
      // The server can commit the change and lose the answer. The code is spent then.
      const refreshed = await reloadSessionFromServer().catch(() => null);
      if (refreshed?.email?.toLowerCase() === email) return true;
      setOtpError(t("auth:errors.verifyFailed"));
      return false;
    }
  }

  function onOtpChange(code: string) {
    setOtp(code);
    setOtpError(undefined);
    if (code.length === OTP_LENGTH) void verifyAndRegister(code);
  }

  const submitTitle = needsEmail
    ? t("auth:registration.continueWithEmailVerification")
    : t("auth:registration.register");

  return (
    <SafeAreaView className="bg-background flex-1">
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1"
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingTop: 48, padding: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <OfflineBanner online={online} checking={retryingConnection} onRetry={retryConnection} />
          {step === "form" ? (
            <>
              <Text className="text-foreground mb-2 text-2xl font-semibold">
                {t("auth:registration.title")}
              </Text>
              <Text className="text-muted-foreground mb-6 text-sm leading-5">
                {t("auth:registration.description")}
              </Text>

              {needsEmail ? (
                <Input
                  label={t("auth:registration.email")}
                  placeholder={t("auth:emailPlaceholder")}
                  value={values.email}
                  onChangeText={(text) => update("email", text)}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isBusy}
                  error={errors.email}
                  helper={t("auth:registration.emailDescription")}
                  accessibilityLabel={t("auth:registration.email")}
                />
              ) : null}

              <Input
                label={t("auth:registration.firstName")}
                placeholder={t("auth:registration.firstNamePlaceholder")}
                value={values.firstName}
                onChangeText={(text) => update("firstName", text)}
                autoCapitalize="words"
                autoComplete="given-name"
                editable={!isBusy}
                error={errors.firstName}
                accessibilityLabel={t("auth:registration.firstName")}
              />
              <Input
                label={t("auth:registration.lastName")}
                placeholder={t("auth:registration.lastNamePlaceholder")}
                value={values.lastName}
                onChangeText={(text) => update("lastName", text)}
                autoCapitalize="words"
                autoComplete="family-name"
                editable={!isBusy}
                error={errors.lastName}
                accessibilityLabel={t("auth:registration.lastName")}
              />

              <View className="mb-2 mt-2">
                <Checkbox
                  value={values.acceptedTerms}
                  onChange={(checked) => update("acceptedTerms", checked)}
                  text={t("auth:registration.acceptTerms")}
                  textSize="sm"
                  disabled={isBusy || !terms}
                />
              </View>
              {termsFailed ? (
                <View>
                  <Text className="text-destructive text-sm">
                    {t("auth:registration.termsUnavailable")}
                  </Text>
                  <Button onPress={retryTerms} title={t("common:retry")} variant="secondary" />
                </View>
              ) : terms?.json ? (
                <View>
                  <Text
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showTerms }}
                    className="text-primary mb-2 ml-8 text-sm font-semibold underline"
                    onPress={() => setShowTerms((shown) => !shown)}
                  >
                    {t(showTerms ? "auth:registration.hideTerms" : "auth:registration.readTerms")}
                  </Text>
                  {showTerms ? <CtfRichText json={terms.json} /> : null}
                </View>
              ) : !terms ? (
                <Text>{t("auth:registration.loadingTerms")}</Text>
              ) : null}
              {errors.acceptedTerms ? (
                <Text className="text-destructive mb-2 text-xs">{errors.acceptedTerms}</Text>
              ) : null}

              <View className="mb-6 mt-2">
                <Checkbox
                  value={values.newsletterOptIn}
                  onChange={(checked) => update("newsletterOptIn", checked)}
                  text={t("auth:registration.newsletterOptIn")}
                  textSize="sm"
                  disabled={isBusy}
                />
              </View>

              <Button
                title={submitTitle}
                variant="primary"
                onPress={() => void onSubmit()}
                isDisabled={actionDisabled}
                isLoading={isBusy}
              />
            </>
          ) : (
            <>
              <Pressable
                onPress={() => setStep("form")}
                className="mb-4 self-start"
                hitSlop={10}
                disabled={isBusy || emailVerified}
                accessibilityRole="button"
                accessibilityLabel={t("auth:registration.back")}
              >
                <MaterialIcons name="arrow-back" size={24} color={themeColors.foreground} />
              </Pressable>
              <Text className="text-foreground mb-4 text-2xl font-semibold">
                {t("auth:checkEmailTitle")}
              </Text>
              <Text className="text-muted-foreground mb-5 text-sm leading-5">
                {t("auth:otpHelper")}
                <Text className="text-foreground font-semibold">{email}</Text>
              </Text>
              <OTPInput
                value={otp}
                onChangeText={onOtpChange}
                length={OTP_LENGTH}
                editable={!isBusy && !emailVerified}
                autoFocus
                error={!!otpError}
              />
              {otpError ? <Text className="text-destructive mt-2 text-sm">{otpError}</Text> : null}
              {emailVerified ? null : (
                <Pressable
                  onPress={() => void onResend()}
                  disabled={actionDisabled || resendIn > 0}
                  className="mt-5 self-start"
                  accessibilityRole="button"
                >
                  <Text
                    className={`text-sm font-semibold ${
                      actionDisabled || resendIn > 0 ? "text-muted-foreground" : "text-primary"
                    }`}
                  >
                    {resendIn > 0
                      ? t("auth:resendCodeCountdown", { seconds: resendIn })
                      : t("auth:resendCode")}
                  </Text>
                </Pressable>
              )}
              <Button
                title={
                  emailVerified
                    ? t("auth:registration.register")
                    : t("auth:registration.verifyAndRegister")
                }
                variant="primary"
                onPress={() => void verifyAndRegister(otp)}
                isDisabled={actionDisabled || otp.length !== OTP_LENGTH}
                isLoading={isBusy}
                style={{ marginTop: 20 }}
              />
            </>
          )}

          <Pressable
            onPress={() => void logout()}
            disabled={isBusy}
            className="mt-8 self-center"
            hitSlop={10}
          >
            <Text className="text-muted-foreground text-sm font-semibold underline">
              {t("auth:registration.signOut")}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
