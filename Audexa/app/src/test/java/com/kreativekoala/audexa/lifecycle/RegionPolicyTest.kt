package com.kreativekoala.audexa.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RegionPolicyTest {
    private val eu = listOf(
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
        "PL", "PT", "RO", "SK", "SI", "ES", "SE",
    )

    @Test fun everyEuMemberIsRestricted() {
        assertEquals(27, eu.size)
        eu.forEach { assertTrue(it, RegionPolicy.restricted(it)) }
    }

    @Test fun otherEeaUkAndSwitzerlandAreRestricted() {
        listOf("IS", "LI", "NO", "GB", "CH").forEach { assertTrue(it, RegionPolicy.restricted(it)) }
    }

    @Test fun ukDependenciesAndEuOverseasRegionsAreRestricted() {
        listOf("IM", "JE", "GG", "GI", "GF", "GP", "MQ", "RE", "YT", "AX").forEach { assertTrue(it, RegionPolicy.restricted(it)) }
    }

    @Test fun theAudienceCountriesOutsideTheRegionAreNot() {
        listOf("AU", "NZ", "US", "CA", "IN", "JP", "BR").forEach { assertFalse(it, RegionPolicy.restricted(it)) }
        // Ireland is in the EEA: the AU, NZ, IE, US audience means Irish phones need Allow.
        assertTrue(RegionPolicy.restricted("IE"))
    }

    @Test fun anyRestrictedSignalWinsSoASimOrNetworkInEuropeCounts() {
        assertTrue(RegionPolicy.restricted("de", "", "US"))
        assertTrue(RegionPolicy.restricted(null, "fr", "NZ"))
        assertTrue(RegionPolicy.restricted("NZ", null, "GB"))
        assertFalse(RegionPolicy.restricted("nz", "au", "US"))
    }

    @Test fun lowerCaseAndPaddingAreAccepted() {
        assertTrue(RegionPolicy.restricted(" de "))
        assertFalse(RegionPolicy.restricted(" nz "))
    }

    @Test fun unknownFailsClosedToRestricted() {
        assertTrue(RegionPolicy.restricted())
        assertTrue(RegionPolicy.restricted(null, null, null))
        assertTrue(RegionPolicy.restricted("", " ", ""))
        assertTrue(RegionPolicy.restricted("X", "ZZZ", "1")) // not country codes: no usable signal
    }

    @Test fun oneKnownOutsideSignalIsEnoughToBeNotRestricted() {
        assertFalse(RegionPolicy.restricted("", null, "NZ"))
    }
}
