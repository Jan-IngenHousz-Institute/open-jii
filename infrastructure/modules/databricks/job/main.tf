terraform {
  required_providers {
    databricks = {
      source                = "databricks/databricks"
      version               = ">= 1.13.0"
      configuration_aliases = [databricks.workspace]
    }
  }
}

# Find smallest available node type
data "databricks_node_type" "smallest" {
  count      = var.use_serverless ? 0 : 1
  local_disk = true
  provider   = databricks.workspace
}

# Find latest Spark version
data "databricks_spark_version" "latest_lts" {
  count             = var.use_serverless ? 0 : 1
  long_term_support = true
  provider          = databricks.workspace
}

resource "databricks_job" "this" {
  name                = var.name
  description         = var.description
  provider            = databricks.workspace
  max_concurrent_runs = var.max_concurrent_runs

  # Set performance target for serverless compute at the job level
  performance_target = var.use_serverless ? var.serverless_performance_target : null

  # Run as configuration
  dynamic "run_as" {
    for_each = var.run_as != null ? [1] : []
    content {
      service_principal_name = var.run_as.service_principal_name
      user_name              = var.run_as.user_name
    }
  }

  # Environment configuration for serverless compute dependencies
  dynamic "environment" {
    for_each = var.environments
    content {
      environment_key = environment.value.environment_key
      spec {
        environment_version = environment.value.spec.environment_version
        dependencies        = environment.value.spec.dependencies
      }
    }
  }

  dynamic "continuous" {
    for_each = var.continuous ? [1] : []
    content {
      pause_status = "PAUSED"
    }
  }

  # Queue configuration
  dynamic "queue" {
    for_each = var.queue != null ? [1] : []
    content {
      enabled = var.queue.enabled
    }
  }

  dynamic "task" {
    for_each = var.tasks
    content {
      task_key = task.value.key

      # A serverless environment applies to notebook tasks only; the Jobs API rejects
      # environment_key on a pipeline task, so a mixed job must not set it there.
      environment_key = var.use_serverless && length(var.environments) > 0 && task.value.task_type == "notebook" ? var.environments[0].environment_key : null

      run_if = task.value.run_if

      dynamic "new_cluster" {
        for_each = (!var.use_serverless && task.value.task_type == "notebook" && task.value.compute_type == "new_cluster") ? [1] : []
        content {
          num_workers         = task.value.single_node ? 0 : task.value.num_workers
          spark_version       = data.databricks_spark_version.latest_lts[0].id
          node_type_id        = task.value.node_type_id != null ? task.value.node_type_id : data.databricks_node_type.smallest[0].id
          driver_node_type_id = task.value.driver_node_type_id
          data_security_mode  = task.value.data_security_mode
          single_user_name    = task.value.single_user_name

          policy_id = task.value.policy_id

          dynamic "aws_attributes" {
            for_each = task.value.aws_attributes != null ? [task.value.aws_attributes] : []
            content {
              availability           = aws_attributes.value.availability
              first_on_demand        = aws_attributes.value.first_on_demand
              zone_id                = aws_attributes.value.zone_id
              spot_bid_price_percent = aws_attributes.value.spot_bid_price_percent
            }
          }

          # Merge global spark configs with task-specific configs, with task configs taking precedence
          spark_conf = merge(
            # Base configuration for single node if applicable
            task.value.single_node ? {
              "spark.databricks.cluster.profile" = "singleNode"
              "spark.master"                     = "local[*]"
            } : {},
            var.spark_conf,
          )
        }
      }

      dynamic "library" {
        for_each = task.value.libraries
        content {
          whl = library.value
        }
      }

      # Only set existing_cluster_id if not using serverless and compute_type is existing_cluster
      existing_cluster_id = (!var.use_serverless && task.value.task_type == "notebook" && task.value.compute_type == "existing_cluster") ? task.value.cluster_id : null

      # Handle task type: notebook or pipeline
      dynamic "notebook_task" {
        for_each = task.value.task_type == "notebook" ? [1] : []
        content {
          notebook_path   = task.value.notebook_path
          base_parameters = task.value.parameters
        }
      }

      dynamic "pipeline_task" {
        for_each = task.value.task_type == "pipeline" ? [1] : []
        content {
          pipeline_id = task.value.pipeline_id
        }
      }

      # Add dependencies
      dynamic "depends_on" {
        for_each = task.value.depends_on != null ? [1] : []
        content {
          task_key = task.value.depends_on
        }
      }

      # Add retry configuration
      retry_on_timeout          = var.continuous ? false : var.task_retry_config.retry_on_timeout
      max_retries               = var.continuous ? 0 : var.task_retry_config.retries
      min_retry_interval_millis = var.continuous ? 0 : var.task_retry_config.min_retry_interval_millis
    }
  }

  # Schedule if provided
  dynamic "schedule" {
    for_each = var.schedule != null ? [1] : []
    content {
      pause_status           = "UNPAUSED"
      quartz_cron_expression = var.schedule
      timezone_id            = var.schedule_timezone
    }
  }

  # Trigger configuration (file_arrival, periodic, or table_update)
  dynamic "trigger" {
    for_each = var.trigger != null ? [1] : []
    content {
      pause_status = var.trigger.pause_status

      dynamic "file_arrival" {
        for_each = var.trigger.file_arrival != null ? [1] : []
        content {
          url                               = var.trigger.file_arrival.url
          min_time_between_triggers_seconds = var.trigger.file_arrival.min_time_between_triggers_seconds
          wait_after_last_change_seconds    = var.trigger.file_arrival.wait_after_last_change_seconds
        }
      }

      dynamic "periodic" {
        for_each = var.trigger.periodic != null ? [1] : []
        content {
          interval = var.trigger.periodic.interval
          unit     = var.trigger.periodic.unit
        }
      }

      dynamic "table_update" {
        for_each = var.trigger.table_update != null ? [1] : []
        content {
          table_names                       = var.trigger.table_update.table_names
          condition                         = var.trigger.table_update.condition
          min_time_between_triggers_seconds = var.trigger.table_update.min_time_between_triggers_seconds
          wait_after_last_change_seconds    = var.trigger.table_update.wait_after_last_change_seconds
        }
      }
    }
  }

  # Email notifications
  dynamic "email_notifications" {
    for_each = var.email_notifications != null ? [1] : []
    content {
      on_start                               = var.email_notifications.on_start
      on_success                             = var.email_notifications.on_success
      on_failure                             = var.email_notifications.on_failure
      on_duration_warning_threshold_exceeded = var.email_notifications.on_duration_warning_threshold_exceeded
      on_streaming_backlog_exceeded          = var.email_notifications.on_streaming_backlog_exceeded
      no_alert_for_skipped_runs              = var.email_notifications.no_alert_for_skipped_runs
    }
  }

  # Webhook notifications (Slack, etc.)
  dynamic "webhook_notifications" {
    for_each = var.webhook_notifications != null ? [1] : []
    content {
      dynamic "on_start" {
        for_each = var.webhook_notifications.on_start != null ? var.webhook_notifications.on_start : []
        content {
          id = on_start.value
        }
      }

      dynamic "on_success" {
        for_each = var.webhook_notifications.on_success != null ? var.webhook_notifications.on_success : []
        content {
          id = on_success.value
        }
      }

      dynamic "on_failure" {
        for_each = var.webhook_notifications.on_failure != null ? var.webhook_notifications.on_failure : []
        content {
          id = on_failure.value
        }
      }

      dynamic "on_duration_warning_threshold_exceeded" {
        for_each = var.webhook_notifications.on_duration_warning_threshold_exceeded != null ? var.webhook_notifications.on_duration_warning_threshold_exceeded : []
        content {
          id = on_duration_warning_threshold_exceeded.value
        }
      }

      dynamic "on_streaming_backlog_exceeded" {
        for_each = var.webhook_notifications.on_streaming_backlog_exceeded != null ? var.webhook_notifications.on_streaming_backlog_exceeded : []
        content {
          id = on_streaming_backlog_exceeded.value
        }
      }
    }
  }

  # table_update.condition isn't round-tripped on refresh, so plans perpetually
  # show it as drift. Ignore post-create.
  lifecycle {
    ignore_changes = [
      trigger[0].table_update[0].condition,
    ]
  }
}

# Single authoritative resource: each apply PUTs the full ACL, so splitting
# across `count` would let resources clobber each other's grants.
resource "databricks_permissions" "job" {
  count    = length(var.permissions) > 0 ? 1 : 0
  provider = databricks.workspace
  job_id   = databricks_job.this.id

  dynamic "access_control" {
    for_each = var.permissions
    content {
      service_principal_name = access_control.value.principal_application_id
      permission_level       = access_control.value.permission_level
    }
  }
}
