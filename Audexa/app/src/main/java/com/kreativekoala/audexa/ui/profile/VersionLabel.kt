package com.kreativekoala.audexa.ui.profile

import com.kreativekoala.audexa.BuildConfig

/** Text shown under Profile > About > Version. Pure, so it runs in plain JVM unit tests. */
fun versionLabel(versionName: String? = BuildConfig.VERSION_NAME): String =
    versionName?.trim().orEmpty().ifEmpty { "-" }
