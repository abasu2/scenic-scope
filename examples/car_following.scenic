# A lead car drives ahead of the ego car in its lane, at a random gap and with random speeds, as in
# a test of automatic emergency braking (AEB).
#
# The main view is the time to collision (TTC): the gap divided by the speed at which the ego car
# closes on the lead car. When the lead car is at least as fast as the ego car, the cars never
# collide ("no conflict"). About a third of the scenes are like that, since
# Pr(lead speed >= ego speed) = 1/3. An edit to try: drag "no conflict" to 0 and make TTC under
# 4 s half of the scenes.
from scenic.core.distributions import distributionFunction

# A stand-in class so the program runs without a simulator model or a map. The road is straight,
# and the cars are 2 m wide and 4.5 m long.
class Car:
    width: 2
    length: 4.5
    height: 1.5

gap = Range(5, 40)                        # d (m), bumper to bumper

ego = new Car with speed Range(10, 20)    # vₑ (m/s)
lead = new Car ahead of ego by gap,
        with speed Range(5, 20)           # vₗ (m/s)

# Views. distributionFunction delays each call until the scene is sampled, so the body sees
# concrete values and can branch on them. TTC is sorted into labelled bins rather than returned as
# a number, so that "no conflict" (an infinite TTC) gets a bar of its own.

@distributionFunction
def ttc(gap, egoSpeed, leadSpeed):
    closing = egoSpeed - leadSpeed        # m/s
    if closing <= 0:
        return "no conflict"
    t = gap / closing                     # s
    if t < 2:
        return "0-2 s"
    if t < 4:
        return "2-4 s"
    if t < 6:
        return "4-6 s"
    if t < 8:
        return "6-8 s"
    return "8+ s"

param view_ttc = ttc(gap, ego.speed, lead.speed)
param view_gap = gap
param view_ego_speed = ego.speed
param view_lead_speed = lead.speed
