# R8 rules for the release build (minify + resource shrinking are on).
# OkHttp, Okio, Retrofit 2.11, Media3, Hilt, Compose, RevenueCat, Play services and
# kotlinx.serialization 1.6 ship their own consumer rules, so they are not kept here.

# Readable crash stack traces in Play (deobfuscated with the mapping.txt in the AAB).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
-keepattributes Signature,InnerClasses,EnclosingMethod,*Annotation*

# API DTOs and models. They are @Serializable (no reflection needed), but an earlier
# minified build shipped empty Retrofit DTOs, so keep these packages whole: they are small.
-keep class com.kreativekoala.audexa.data.model.** { *; }
-keep class com.kreativekoala.audexa.data.remote.** { *; }
-keep @kotlinx.serialization.Serializable class com.kreativekoala.audexa.** { *; }

# Retrofit service interfaces (also in Retrofit 2.11's own rules; kept explicit).
-keep,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}

# kotlinx.serialization: generated serializers and companions.
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers @kotlinx.serialization.Serializable class ** {
    static **$* INSTANCE;
    kotlinx.serialization.KSerializer serializer(...);
}
-if @kotlinx.serialization.Serializable class **
-keepclassmembers class <1> {
    static <1>$Companion Companion;
}
-if @kotlinx.serialization.Serializable class ** {
    static **$* INSTANCE;
}
-keepclassmembers class <1>$<3> {
    kotlinx.serialization.KSerializer serializer(...);
}

# Supabase-kt and Ktor: serializers resolved by type at runtime, engines via ServiceLoader.
-keep class io.github.jan.supabase.** { *; }
-dontwarn io.github.jan.supabase.**
-keep class io.ktor.** { *; }
-dontwarn io.ktor.**

# ONNX Runtime (on-device Kokoro): the AAR ships no consumer rules and its JNI code
# looks up ai.onnxruntime classes, constructors and fields by name.
-keep class ai.onnxruntime.** { *; }

-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn retrofit2.**
-dontwarn org.slf4j.**
-dontwarn com.emergetools.snapshots.annotations.IgnoreEmergeSnapshot

# Room (incl. WorkManager's WorkDatabase): generated _Impl classes are created by name.
-keep class * extends androidx.room.RoomDatabase { <init>(); }

# Firebase component registrars are instantiated by name from manifest metadata.
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }

# WorkManager 2.9 instantiates its InputMerger by reflection; R8 full mode strips the
# no-arg constructor and every worker then fails ("Could not create Input Merger").
-keep class * extends androidx.work.InputMerger { <init>(); }
