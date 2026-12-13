export interface NotificationContent {
  subject: string;
  path: string;
  action: string;
  fields: string[][];
  emailFields?: string[][];
}
