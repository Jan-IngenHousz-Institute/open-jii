export enum ErrorCodes {
  // ==================== Controller Layer - HTTP Status Aligned ====================
  // Location: src/*/presentation/
  // Controllers use error codes that align with HTTP status codes they return.
  BAD_REQUEST = "BAD_REQUEST", // Invalid request data (400)
  UNAUTHORIZED = "UNAUTHORIZED", // Authentication required (401)
  FORBIDDEN = "FORBIDDEN", // Access denied (403)
  NOT_FOUND = "NOT_FOUND", // Resource not found (404)
  CONFLICT = "CONFLICT", // Resource conflict (409)
  UNPROCESSABLE_ENTITY = "UNPROCESSABLE_ENTITY", // Validation failed (422)
  INTERNAL_SERVER_ERROR = "INTERNAL_SERVER_ERROR", // Server error (500)
  SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE", // External service unavailable (503)

  // ==================== Guards & Authentication ====================
  // Location: src/common/guards/
  HMAC_AUTHENTICATION_FAILED = "HMAC_AUTHENTICATION_FAILED", // HMAC verification failed
  API_KEY_INVALID = "API_KEY_INVALID", // API key validation failed
  AUTH_TOKEN_INVALID = "AUTH_TOKEN_INVALID", // Auth token validation failed
  MISSING_CREDENTIALS = "MISSING_CREDENTIALS", // Required auth credentials missing

  // ==================== Configuration ====================
  // Location: src/common/modules/*/services/config/
  CONFIG_INVALID = "CONFIG_INVALID", // Generic config validation failed
  DATABRICKS_CONFIG_INVALID = "DATABRICKS_CONFIG_INVALID", // Databricks config specific
  AWS_CONFIG_INVALID = "AWS_CONFIG_INVALID", // AWS config specific
  EMAIL_CONFIG_INVALID = "EMAIL_CONFIG_INVALID", // Email config specific
  MAILCHIMP_CONFIG_INVALID = "MAILCHIMP_CONFIG_INVALID", // Mailchimp config specific
  ANALYTICS_CONFIG_INVALID = "ANALYTICS_CONFIG_INVALID", // Analytics config specific

  // ==================== Databricks Operations ====================
  // Location: src/common/modules/databricks/
  DATABRICKS_AUTH_FAILED = "DATABRICKS_AUTH_FAILED", // Authentication with Databricks failed
  DATABRICKS_SQL_FAILED = "DATABRICKS_SQL_FAILED", // SQL query/execution failed
  DATABRICKS_JOB_FAILED = "DATABRICKS_JOB_FAILED", // Job trigger/execution failed
  DATABRICKS_PIPELINE_FAILED = "DATABRICKS_PIPELINE_FAILED", // Pipeline operations failed
  DATABRICKS_FILE_FAILED = "DATABRICKS_FILE_FAILED", // File upload/delete/lookup failed
  DATABRICKS_VOLUME_FAILED = "DATABRICKS_VOLUME_FAILED", // Volume create/get failed
  DATABRICKS_TABLE_FAILED = "DATABRICKS_TABLE_FAILED", // Table operations failed
  DATABRICKS_WORKSPACE_FAILED = "DATABRICKS_WORKSPACE_FAILED", // Workspace operations failed
  DATABRICKS_REFRESH_FAILED = "DATABRICKS_REFRESH_FAILED", // Refresh operations failed
  DATABRICKS_GATEWAY_FAILED = "DATABRICKS_GATEWAY_FAILED", // Model gateway request failed

  // ==================== Serving Store Operations ====================
  // Location: src/common/modules/serving-store/
  SERVING_STORE_QUERY_FAILED = "SERVING_STORE_QUERY_FAILED", // A read from the store failed

  // ==================== AWS Operations ====================
  // Location: src/common/modules/aws/
  AWS_LOCATION_FAILED = "AWS_LOCATION_FAILED", // AWS Location Service failed
  AWS_COGNITO_TOKEN_FAILED = "AWS_COGNITO_TOKEN_FAILED", // Cognito OpenID token retrieval failed
  AWS_COGNITO_CREDENTIALS_FAILED = "AWS_COGNITO_CREDENTIALS_FAILED", // Cognito credentials retrieval failed
  AWS_IOT_ATTACH_POLICY_FAILED = "AWS_IOT_ATTACH_POLICY_FAILED", // IoT policy attachment to Cognito identity failed
  AWS_IOT_CREATE_THING_FAILED = "AWS_IOT_CREATE_THING_FAILED", // IoT CreateThing / group attachment failed
  AWS_IOT_DELETE_THING_FAILED = "AWS_IOT_DELETE_THING_FAILED", // IoT DeleteThing failed
  AWS_IOT_CREATE_CERT_FAILED = "AWS_IOT_CREATE_CERT_FAILED", // IoT CreateKeysAndCertificate failed
  AWS_IOT_ATTACH_PRINCIPAL_FAILED = "AWS_IOT_ATTACH_PRINCIPAL_FAILED", // IoT Attach/DetachThingPrincipal failed
  AWS_IOT_ATTACH_CERT_POLICY_FAILED = "AWS_IOT_ATTACH_CERT_POLICY_FAILED", // IoT AttachPolicy to certificate failed
  AWS_IOT_UPDATE_CERT_FAILED = "AWS_IOT_UPDATE_CERT_FAILED", // IoT UpdateCertificate status failed
  AWS_IOT_DESCRIBE_ENDPOINT_FAILED = "AWS_IOT_DESCRIBE_ENDPOINT_FAILED", // IoT DescribeEndpoint failed
  AWS_IOT_LIST_PRINCIPALS_FAILED = "AWS_IOT_LIST_PRINCIPALS_FAILED", // IoT ListThingPrincipals failed
  AWS_IOT_SEARCH_INDEX_FAILED = "AWS_IOT_SEARCH_INDEX_FAILED", // IoT fleet-index connectivity search failed
  AWS_S3_PRESIGN_FAILED = "AWS_S3_PRESIGN_FAILED", // S3 pre-signed URL generation failed
  AWS_S3_READ_FAILED = "AWS_S3_READ_FAILED", // S3 object could not be read
  AWS_CLOUDWATCH_READ_FAILED = "AWS_CLOUDWATCH_READ_FAILED", // CloudWatch GetMetricData failed
  AWS_CLOUDWATCH_PUBLISH_FAILED = "AWS_CLOUDWATCH_PUBLISH_FAILED", // CloudWatch PutMetricData failed
  AWS_RDS_DESCRIBE_FAILED = "AWS_RDS_DESCRIBE_FAILED", // RDS DescribeDBClusters failed
  AWS_OPERATION_FAILED = "AWS_OPERATION_FAILED", // Other AWS operations failed

  // ==================== Email Operations ====================
  // Location: src/common/modules/email/
  EMAIL_SEND_FAILED = "EMAIL_SEND_FAILED", // Email sending failed
  EMAIL_TRANSPORT_VERIFY_FAILED = "EMAIL_TRANSPORT_VERIFY_FAILED", // SMTP login check failed
  EMAIL_RELAY_UNREACHABLE = "EMAIL_RELAY_UNREACHABLE", // Could not reach the mail relay at all

  // ==================== Mailchimp / Newsletter ====================
  // Location: src/common/modules/mailchimp/
  MAILCHIMP_NOT_CONFIGURED = "MAILCHIMP_NOT_CONFIGURED", // Newsletter provider not configured on this environment
  MAILCHIMP_SUBSCRIBE_FAILED = "MAILCHIMP_SUBSCRIBE_FAILED", // Subscribe/upsert member failed
  MAILCHIMP_FORGOTTEN_EMAIL = "MAILCHIMP_FORGOTTEN_EMAIL", // Address was permanently deleted (GDPR erasure) and cannot be re-added via the API
  MAILCHIMP_UNSUBSCRIBE_FAILED = "MAILCHIMP_UNSUBSCRIBE_FAILED", // Unsubscribe member failed
  MAILCHIMP_STATUS_FAILED = "MAILCHIMP_STATUS_FAILED", // Member status lookup failed
  MAILCHIMP_DELETE_FAILED = "MAILCHIMP_DELETE_FAILED", // Permanent member delete failed

  // ==================== Analytics & Feature Flags ====================
  // Location: src/common/modules/analytics/
  ANALYTICS_INIT_FAILED = "ANALYTICS_INIT_FAILED", // Analytics/PostHog initialization failed
  FEATURE_FLAG_FAILED = "FEATURE_FLAG_FAILED", // Feature flag check failed

  // ==================== Domain Operations - Macros ====================
  // Location: src/macros/application/use-cases/
  MACRO_CREATE_FAILED = "MACRO_CREATE_FAILED", // Failed to create macro
  MACRO_UPDATE_FAILED = "MACRO_UPDATE_FAILED", // Failed to update macro
  MACRO_DELETE_FAILED = "MACRO_DELETE_FAILED", // Failed to delete macro
  MACRO_NOT_FOUND = "MACRO_NOT_FOUND", // Macro not found
  MACRO_PROTOCOLS_ADD_FAILED = "MACRO_PROTOCOLS_ADD_FAILED", // Failed to add compatible protocols
  MACRO_PROTOCOLS_REMOVE_FAILED = "MACRO_PROTOCOLS_REMOVE_FAILED", // Failed to remove compatible protocol
  MACRO_PROTOCOLS_LIST_FAILED = "MACRO_PROTOCOLS_LIST_FAILED", // Failed to list compatible protocols
  MACRO_EXECUTION_FAILED = "MACRO_EXECUTION_FAILED", // Lambda macro execution failed
  MACRO_BATCH_VALIDATION_FAILED = "MACRO_BATCH_VALIDATION_FAILED", // Batch request validation failed

  // ==================== Domain Operations - Workbooks ====================
  // Location: src/workbooks/application/use-cases/
  WORKBOOK_CREATE_FAILED = "WORKBOOK_CREATE_FAILED", // Failed to create workbook
  WORKBOOK_UPDATE_FAILED = "WORKBOOK_UPDATE_FAILED", // Failed to update workbook
  WORKBOOK_DELETE_FAILED = "WORKBOOK_DELETE_FAILED", // Failed to delete workbook
  WORKBOOK_NOT_FOUND = "WORKBOOK_NOT_FOUND", // Workbook not found
  WORKBOOK_VERSION_NOT_FOUND = "WORKBOOK_VERSION_NOT_FOUND", // Workbook version not found
  WORKBOOK_VERSION_CREATE_FAILED = "WORKBOOK_VERSION_CREATE_FAILED", // Failed to create workbook version

  // ==================== Domain Operations - Protocols ====================
  // Location: src/protocols/application/use-cases/
  PROTOCOL_CREATE_FAILED = "PROTOCOL_CREATE_FAILED", // Failed to create protocol
  PROTOCOL_UPDATE_FAILED = "PROTOCOL_UPDATE_FAILED", // Failed to update protocol
  PROTOCOL_DELETE_FAILED = "PROTOCOL_DELETE_FAILED", // Failed to delete protocol
  PROTOCOL_NOT_FOUND = "PROTOCOL_NOT_FOUND", // Protocol not found
  PROTOCOL_MACROS_ADD_FAILED = "PROTOCOL_MACROS_ADD_FAILED", // Failed to add compatible macros
  PROTOCOL_MACROS_REMOVE_FAILED = "PROTOCOL_MACROS_REMOVE_FAILED", // Failed to remove compatible macro
  PROTOCOL_MACROS_LIST_FAILED = "PROTOCOL_MACROS_LIST_FAILED", // Failed to list compatible macros

  // ==================== Domain Operations - IoT Devices ====================
  // Location: src/iot/application/use-cases/
  IOT_DEVICE_DELETE_FAILED = "IOT_DEVICE_DELETE_FAILED", // Failed to delete device
  IOT_DEVICE_NOT_FOUND = "IOT_DEVICE_NOT_FOUND", // Device not found
  IOT_DEVICE_ALREADY_EXISTS = "IOT_DEVICE_ALREADY_EXISTS", // Device serial number or thing name already registered
  IOT_DEVICE_OWNED_BY_ANOTHER_USER = "IOT_DEVICE_OWNED_BY_ANOTHER_USER", // Install id registered by a different user
  IOT_CREDENTIALS_INVALID_STATE = "IOT_CREDENTIALS_INVALID_STATE", // Credential op not allowed from the device's current status
  IOT_CREDENTIALS_ISSUE_FAILED = "IOT_CREDENTIALS_ISSUE_FAILED", // Failed to issue device certificate
  IOT_CREDENTIALS_REVOKE_FAILED = "IOT_CREDENTIALS_REVOKE_FAILED", // Failed to revoke device certificate
  IOT_CREDENTIALS_ROTATE_FAILED = "IOT_CREDENTIALS_ROTATE_FAILED", // Failed to rotate device certificate
  IOT_DEVICE_RETIRE_FAILED = "IOT_DEVICE_RETIRE_FAILED", // Failed to take a device out of service
  IOT_DEVICE_REINSTATE_FAILED = "IOT_DEVICE_REINSTATE_FAILED", // Failed to return a retired device to the registry
  GITHUB_RELEASES_FAILED = "GITHUB_RELEASES_FAILED", // Failed to read firmware releases from GitHub
  ROR_UNAVAILABLE = "ROR_UNAVAILABLE", // The Research Organization Registry could not be reached
  ROR_RECORD_NOT_FOUND = "ROR_RECORD_NOT_FOUND", // ROR has no record with that identifier
  ROR_RECORD_NOT_ACTIVE = "ROR_RECORD_NOT_ACTIVE", // The ROR record is inactive or withdrawn
  ROR_RECORD_CHANGED = "ROR_RECORD_CHANGED", // ROR now holds a value other than the one the owner was shown
  AFFILIATION_CHANGED = "AFFILIATION_CHANGED", // The stored affiliation is no longer the one the pick started from
  ORCID_UNAVAILABLE = "ORCID_UNAVAILABLE", // ORCID could not be reached, or did not answer for the record
  ORCID_NOT_CONNECTED = "ORCID_NOT_CONNECTED", // The caller has no connected ORCID account
  ORCID_RECORD_CHANGED = "ORCID_RECORD_CHANGED", // The ORCID record now holds a value other than the one the caller was shown

  // ==================== Domain Operations - Users ====================
  // Location: src/users/application/use-cases/
  USER_CREATE_FAILED = "USER_CREATE_FAILED", // Failed to create user
  USER_UPDATE_FAILED = "USER_UPDATE_FAILED", // Failed to update user
  USER_DELETE_FAILED = "USER_DELETE_FAILED", // Failed to delete user
  USER_NOT_FOUND = "USER_NOT_FOUND", // User not found
  USER_PROFILE_NOT_FOUND = "USER_PROFILE_NOT_FOUND", // User profile not found
  USER_IS_ONLY_ADMIN = "USER_IS_ONLY_ADMIN", // Cannot delete sole admin
  USER_IS_ONLY_ORG_OWNER = "USER_IS_ONLY_ORG_OWNER", // Cannot delete the sole owner of a shared organization

  // ==================== Domain Operations - Experiments Core ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_CREATE_FAILED = "EXPERIMENT_CREATE_FAILED", // Failed to create experiment
  EXPERIMENT_UPDATE_FAILED = "EXPERIMENT_UPDATE_FAILED", // Failed to update experiment
  EXPERIMENT_DELETE_FAILED = "EXPERIMENT_DELETE_FAILED", // Failed to delete experiment
  EXPERIMENT_NOT_FOUND = "EXPERIMENT_NOT_FOUND", // Experiment not found
  EXPERIMENT_DUPLICATE_NAME = "EXPERIMENT_DUPLICATE_NAME", // Name already exists
  EXPERIMENT_INVALID_STATE = "EXPERIMENT_INVALID_STATE", // Invalid state for operation

  // ==================== Domain Operations - Experiment Join Codes ====================
  // Location: src/experiments/application/use-cases/experiment-join-codes/
  // Two 404s, so a joiner learns whether to re-type the code or ask the organizer.
  JOIN_CODE_NOT_FOUND = "JOIN_CODE_NOT_FOUND", // No code with that value has ever existed
  JOIN_CODE_EXPIRED = "JOIN_CODE_EXPIRED", // Code exists but was revoked or has passed its expiry

  // ==================== Domain Operations - Experiments Data ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_DATA_UPLOAD_FAILED = "EXPERIMENT_DATA_UPLOAD_FAILED", // Data upload failed
  EXPERIMENT_DATA_DOWNLOAD_FAILED = "EXPERIMENT_DATA_DOWNLOAD_FAILED", // Data download failed
  PAGE_TOO_LARGE = "PAGE_TOO_LARGE", // A page holds more data than one read can return

  // ==================== Domain Operations - Experiments Protocols ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_PROTOCOLS_ADD_FAILED = "EXPERIMENT_PROTOCOLS_ADD_FAILED", // Failed to add protocols
  EXPERIMENT_PROTOCOLS_REMOVE_FAILED = "EXPERIMENT_PROTOCOLS_REMOVE_FAILED", // Failed to remove protocol
  EXPERIMENT_PROTOCOLS_LIST_FAILED = "EXPERIMENT_PROTOCOLS_LIST_FAILED", // Failed to list protocols

  // ==================== Domain Operations - Experiments Locations ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_LOCATIONS_CREATE_FAILED = "EXPERIMENT_LOCATIONS_CREATE_FAILED", // Failed to create locations
  EXPERIMENT_LOCATIONS_UPDATE_FAILED = "EXPERIMENT_LOCATIONS_UPDATE_FAILED", // Failed to update locations
  EXPERIMENT_LOCATIONS_LIST_FAILED = "EXPERIMENT_LOCATIONS_LIST_FAILED", // Failed to list locations

  // ==================== Domain Operations - Experiments Members ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_MEMBERS_ADD_FAILED = "EXPERIMENT_MEMBERS_ADD_FAILED", // Failed to add members
  EXPERIMENT_MEMBERS_REMOVE_FAILED = "EXPERIMENT_MEMBERS_REMOVE_FAILED", // Failed to remove members
  EXPERIMENT_MEMBERS_UPDATE_FAILED = "EXPERIMENT_MEMBERS_UPDATE_FAILED", // Failed to update member role

  // ==================== Domain Operations - Experiments Visualizations ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_VISUALIZATIONS_CREATE_FAILED = "EXPERIMENT_VISUALIZATIONS_CREATE_FAILED", // Failed to create visualization
  EXPERIMENT_VISUALIZATIONS_UPDATE_FAILED = "EXPERIMENT_VISUALIZATIONS_UPDATE_FAILED", // Failed to update visualization
  EXPERIMENT_VISUALIZATIONS_DELETE_FAILED = "EXPERIMENT_VISUALIZATIONS_DELETE_FAILED", // Failed to delete visualization
  EXPERIMENT_VISUALIZATIONS_LIST_FAILED = "EXPERIMENT_VISUALIZATIONS_LIST_FAILED", // Failed to list visualizations

  // ==================== Domain Operations - Experiments Dashboards ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_DASHBOARDS_CREATE_FAILED = "EXPERIMENT_DASHBOARDS_CREATE_FAILED", // Failed to create dashboard
  EXPERIMENT_DASHBOARDS_UPDATE_FAILED = "EXPERIMENT_DASHBOARDS_UPDATE_FAILED", // Failed to update dashboard
  EXPERIMENT_DASHBOARDS_DELETE_FAILED = "EXPERIMENT_DASHBOARDS_DELETE_FAILED", // Failed to delete dashboard
  EXPERIMENT_DASHBOARDS_LIST_FAILED = "EXPERIMENT_DASHBOARDS_LIST_FAILED", // Failed to list dashboards

  // ==================== Domain Operations - Experiments Annotations ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_ANNOTATIONS_ADD_FAILED = "EXPERIMENT_ANNOTATIONS_ADD_FAILED", // Failed to add annotations
  EXPERIMENT_ANNOTATIONS_UPDATE_FAILED = "EXPERIMENT_ANNOTATIONS_UPDATE_FAILED", // Failed to update annotation
  EXPERIMENT_ANNOTATIONS_DELETE_FAILED = "EXPERIMENT_ANNOTATIONS_DELETE_FAILED", // Failed to delete annotations

  // ==================== Domain Operations - Experiments Metadata ====================
  // Location: src/experiments/application/use-cases/
  EXPERIMENT_METADATA_CREATE_FAILED = "EXPERIMENT_METADATA_CREATE_FAILED", // Failed to create metadata
  EXPERIMENT_METADATA_UPDATE_FAILED = "EXPERIMENT_METADATA_UPDATE_FAILED", // Failed to update metadata
  EXPERIMENT_METADATA_DELETE_FAILED = "EXPERIMENT_METADATA_DELETE_FAILED", // Failed to delete metadata
  EXPERIMENT_METADATA_FETCH_FAILED = "EXPERIMENT_METADATA_FETCH_FAILED", // Failed to fetch metadata

  // ==================== Services ====================
  // Location: src/experiments/application/services/
  EMBARGO_PROCESSING_FAILED = "EMBARGO_PROCESSING_FAILED", // Failed to process embargoes

  // Location: src/notifications/application/services/
  NOTIFICATION_RETENTION_FAILED = "NOTIFICATION_RETENTION_FAILED", // Failed to delete expired notifications
  NOTIFICATION_UNSUBSCRIBE_LINK_INVALID = "NOTIFICATION_UNSUBSCRIBE_LINK_INVALID", // Unsubscribe token failed verification

  // Location: src/health/application/services/
  DEPENDENCY_HEALTH_PUBLISH_FAILED = "DEPENDENCY_HEALTH_PUBLISH_FAILED", // Dependency health metrics not published

  // ==================== Library ====================
  // Location: src/library/application/services/
  LIBRARY_SYNC_FAILED = "LIBRARY_SYNC_FAILED", // A document could not be read or stored
  LIBRARY_DOCS_REFUSED = "LIBRARY_DOCS_REFUSED", // The docs file is broken or would remove too much
  LIBRARY_PAPER_CHANGED = "LIBRARY_PAPER_CHANGED", // A paper's text is not the approved text

  // ==================== Assistant ====================
  // Location: src/assistant/application/services/
  ASSISTANT_ANSWER_FAILED = "ASSISTANT_ANSWER_FAILED", // The model gave no complete answer
  ASSISTANT_ANSWER_NOT_SAVED = "ASSISTANT_ANSWER_NOT_SAVED", // The end of an answer was not stored
  ASSISTANT_CHANGE_NOT_CHECKED = "ASSISTANT_CHANGE_NOT_CHECKED", // The check before a change gave no answer
  ASSISTANT_CHANGE_NOT_STORED = "ASSISTANT_CHANGE_NOT_STORED", // What became of a change was not stored
  ASSISTANT_CHANGE_NOT_UNDONE = "ASSISTANT_CHANGE_NOT_UNDONE", // A change was skipped when its answer was undone
  ASSISTANT_CLEAN_UP_FAILED = "ASSISTANT_CLEAN_UP_FAILED", // Old answer logs were not removed
  ASSISTANT_MEMORY_NOT_SAVED = "ASSISTANT_MEMORY_NOT_SAVED", // A change to the memory was not stored
  ASSISTANT_SETTING_INVALID = "ASSISTANT_SETTING_INVALID", // The assistant-answers payload is incomplete

  // ==================== Domain Operations - Project Transfer ====================
  // Location: src/experiments/application/use-cases/project-transfer/
  PROJECT_TRANSFER_FAILED = "PROJECT_TRANSFER_FAILED", // Project transfer webhook failed
}
